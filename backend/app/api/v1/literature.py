"""Authenticated Module 05 scientific literature discovery & project collection endpoints."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit_event
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.literature_utils import (
    canonical_dedup_key,
    compute_metadata_sha256,
    doi_url,
    is_reusable_license,
    normalize_doi,
)
from app.core.logging import request_id_ctx
from app.core.rate_limit import enforce_api_rate_limit, extract_client_ip
from app.core.schema_validation import append_research_history, normalize_optional_text
from app.core.security import (
    authorize_project_owner,
    authorize_project_read,
    get_current_active_user,
)
from app.db.session import get_db_session
from app.models.literature import Paper, ProjectPaper
from app.models.research import User
from app.schemas.common import ApiEnvelope, ResponseMeta
from app.schemas.literature import (
    AuthorInfo,
    DiscoveredPaperItem,
    LiteratureSearchRequest,
    LiteratureSearchResponse,
    ProjectPaperRecordResponse,
    ProjectPaperSaveRequest,
    ProviderName,
)
from app.services.literature.aggregator import (
    LiteratureDiscoveryService,
    get_literature_service,
)
from app.services.literature.base import LiteratureSearchQuery

router = APIRouter(
    tags=["literature"],
    dependencies=[Depends(enforce_api_rate_limit)],
)


def _req_id(request: Request) -> str:
    return getattr(request.state, "request_id", request_id_ctx.get())


def _literature_service_dep(settings: Settings = Depends(get_settings)) -> LiteratureDiscoveryService:
    return get_literature_service(settings)


def _normalize_authors(raw_authors: list[Any]) -> list[AuthorInfo]:
    result: list[AuthorInfo] = []
    for entry in raw_authors:
        if isinstance(entry, AuthorInfo):
            result.append(entry)
        elif isinstance(entry, dict) and entry.get("name"):
            result.append(
                AuthorInfo(
                    name=str(entry["name"]),
                    orcid=entry.get("orcid"),
                    affiliation=entry.get("affiliation"),
                )
            )
        elif isinstance(entry, str) and entry.strip():
            result.append(AuthorInfo(name=entry.strip()))
    return result


def _to_project_paper_response(
    link: ProjectPaper,
    paper: Paper,
    *,
    already_in_project: bool = False,
    duplicate_paper_reused: bool = False,
) -> ProjectPaperRecordResponse:
    return ProjectPaperRecordResponse(
        link_id=link.id,
        project_id=link.project_id,
        paper_id=paper.id,
        title=paper.title,
        authors=_normalize_authors(paper.authors or []),
        abstract=paper.abstract,
        venue=paper.venue,
        doi=paper.doi,
        doi_url=doi_url(paper.doi),
        publication_date=paper.publication_date,
        publication_year=paper.publication_year,
        source_provider=paper.source_provider,
        external_ids=paper.external_ids or {},
        is_open_access=paper.is_open_access,
        oa_status=paper.oa_status,
        oa_url=paper.oa_url,
        source_url=paper.source_url,
        license_note=paper.license_note,
        license_url=paper.license_url,
        pdf_reusable_confirmed=is_reusable_license(paper.license_url, paper.license_note),
        relevance_note=link.relevance_note,
        ingest_status=paper.ingest_status,
        already_in_project=already_in_project,
        duplicate_paper_reused=duplicate_paper_reused,
        added_at=link.created_at,
    )


async def _annotate_saved_status(
    db: AsyncSession,
    *,
    items: list[dict[str, Any]],
    current_user: User,
    project_id: UUID | None,
) -> list[DiscoveredPaperItem]:
    if project_id is not None:
        await authorize_project_read(db, project_id=project_id, actor=current_user)

    dois = [item["doi"] for item in items if item.get("doi")]
    sha_map: dict[str, str] = {
        item["dedup_key"]: compute_metadata_sha256(
            owner_id=str(current_user.id),
            canonical_key=item["dedup_key"],
        )
        for item in items
    }
    shas = list(sha_map.values())

    saved_by_doi: dict[str, UUID] = {}
    saved_by_sha: dict[str, UUID] = {}
    if dois or shas:
        filters = []
        if dois:
            filters.append(Paper.doi.in_(dois))
        if shas:
            filters.append(Paper.sha256.in_(shas))
        res = await db.execute(
            select(Paper).where(Paper.uploaded_by == current_user.id, or_(*filters))
        )
        for p in res.scalars().all():
            if p.doi:
                saved_by_doi[p.doi] = p.id
            if p.sha256:
                saved_by_sha[p.sha256] = p.id

    project_paper_ids: set[UUID] = set()
    if project_id is not None:
        pp_res = await db.execute(
            select(ProjectPaper).where(ProjectPaper.project_id == project_id)
        )
        project_paper_ids = {pp.paper_id for pp in pp_res.scalars().all()}

    annotated: list[DiscoveredPaperItem] = []
    for raw in items:
        saved_id = (
            saved_by_doi.get(raw["doi"]) if raw.get("doi") else None
        ) or saved_by_sha.get(sha_map[raw["dedup_key"]])
        annotated.append(
            DiscoveredPaperItem.model_validate(
                {
                    **raw,
                    "saved_paper_id": saved_id,
                    "already_in_project": bool(saved_id and saved_id in project_paper_ids),
                }
            )
        )
    return annotated


async def _execute_search(
    payload: LiteratureSearchRequest,
    *,
    request: Request,
    current_user: User,
    db: AsyncSession,
    service: LiteratureDiscoveryService,
) -> ApiEnvelope[LiteratureSearchResponse]:
    query = LiteratureSearchQuery(
        query=payload.query,
        topic=payload.topic,
        compound=payload.compound,
        reaction_family=payload.reaction_family,
        catalyst=payload.catalyst,
        solvent=payload.solvent,
        title=payload.title,
        doi=payload.doi,
        author=payload.author,
        year_from=payload.year_from,
        year_to=payload.year_to,
        open_access_only=payload.open_access_only,
        providers=tuple(payload.providers),
        page=payload.page,
        per_page=payload.per_page,
    )
    raw_result = await service.search(query)
    items = await _annotate_saved_status(
        db,
        items=raw_result["items"],
        current_user=current_user,
        project_id=payload.project_id,
    )
    await db.commit()

    response_model = LiteratureSearchResponse(
        items=items,
        page=raw_result["page"],
        per_page=raw_result["per_page"],
        total_estimated=raw_result["total_estimated"],
        has_next_page=raw_result["has_next_page"],
        duplicates_merged=raw_result["duplicates_merged"],
        cache_hit=raw_result["cache_hit"],
        providers=raw_result["providers"],
    )
    return ApiEnvelope(
        data=response_model,
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post("/literature/search", response_model=ApiEnvelope[LiteratureSearchResponse])
async def search_literature_post(
    payload: LiteratureSearchRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
    service: LiteratureDiscoveryService = Depends(_literature_service_dep),
) -> ApiEnvelope[LiteratureSearchResponse]:
    """Search OpenAlex and Crossref across topic, compound, catalyst, solvent, DOI, or author."""
    return await _execute_search(
        payload,
        request=request,
        current_user=current_user,
        db=db,
        service=service,
    )


@router.get("/literature/search", response_model=ApiEnvelope[LiteratureSearchResponse])
async def search_literature_get(
    request: Request,
    query: str | None = Query(default=None, max_length=300),
    topic: str | None = Query(default=None, max_length=200),
    compound: str | None = Query(default=None, max_length=200),
    reaction_family: str | None = Query(default=None, max_length=200),
    catalyst: str | None = Query(default=None, max_length=200),
    solvent: str | None = Query(default=None, max_length=200),
    title: str | None = Query(default=None, max_length=400),
    doi: str | None = Query(default=None, max_length=256),
    author: str | None = Query(default=None, max_length=200),
    year_from: int | None = Query(default=None, ge=1800, le=2100),
    year_to: int | None = Query(default=None, ge=1800, le=2100),
    open_access_only: bool = Query(default=False),
    providers: list[ProviderName] = Query(default=["openalex", "crossref"]),
    page: int = Query(default=1, ge=1, le=200),
    per_page: int = Query(default=20, ge=1, le=50),
    project_id: UUID | None = Query(default=None),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
    service: LiteratureDiscoveryService = Depends(_literature_service_dep),
) -> ApiEnvelope[LiteratureSearchResponse]:
    """GET variant for OpenAlex and Crossref literature search with pagination and filters."""
    payload = LiteratureSearchRequest(
        query=query,
        topic=topic,
        compound=compound,
        reaction_family=reaction_family,
        catalyst=catalyst,
        solvent=solvent,
        title=title,
        doi=doi,
        author=author,
        year_from=year_from,
        year_to=year_to,
        open_access_only=open_access_only,
        providers=providers,
        page=page,
        per_page=per_page,
        project_id=project_id,
    )
    return await _execute_search(
        payload,
        request=request,
        current_user=current_user,
        db=db,
        service=service,
    )


@router.get(
    "/projects/{project_id}/papers",
    response_model=ApiEnvelope[list[ProjectPaperRecordResponse]],
)
async def list_project_papers(
    project_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[list[ProjectPaperRecordResponse]]:
    """List saved papers in an accessible project's literature collection."""
    await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    links_res = await db.execute(
        select(ProjectPaper)
        .where(ProjectPaper.project_id == project_id)
        .order_by(ProjectPaper.created_at.desc())
    )
    links = list(links_res.scalars().all())
    paper_ids = [link.paper_id for link in links]
    papers_by_id: dict[UUID, Paper] = {}
    if paper_ids:
        papers_res = await db.execute(select(Paper).where(Paper.id.in_(paper_ids)))
        papers_by_id = {p.id: p for p in papers_res.scalars().all()}

    records = [
        _to_project_paper_response(link, papers_by_id[link.paper_id], already_in_project=True)
        for link in links
        if link.paper_id in papers_by_id
    ]
    await db.commit()
    return ApiEnvelope(
        data=records,
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/projects/{project_id}/papers",
    status_code=status.HTTP_201_CREATED,
    response_model=ApiEnvelope[ProjectPaperRecordResponse],
)
async def save_paper_to_project(
    project_id: UUID,
    payload: ProjectPaperSaveRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[ProjectPaperRecordResponse]:
    """Persist a discovered publication into papers and attach it to project_papers cleanly."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )

    normalized_doi = normalize_doi(payload.doi)
    dedup_key = canonical_dedup_key(
        {
            "doi": normalized_doi,
            "title": payload.title,
            "publication_year": payload.publication_year,
        }
    )
    meta_sha256 = compute_metadata_sha256(
        owner_id=str(current_user.id),
        canonical_key=dedup_key,
    )

    # Deduplicate against caller's existing Paper rows
    lookup_filters = [Paper.sha256 == meta_sha256]
    if normalized_doi:
        lookup_filters.append(Paper.doi == normalized_doi)
    existing_paper_res = await db.execute(
        select(Paper).where(Paper.uploaded_by == current_user.id, or_(*lookup_filters))
    )
    paper = existing_paper_res.scalar_one_or_none()
    reused_paper = paper is not None

    normalized_authors = [a.model_dump() for a in _normalize_authors(payload.authors)]
    cleaned_note = normalize_optional_text(payload.relevance_note, max_length=2000)

    if paper is None:
        paper = Paper(
            uploaded_by=current_user.id,
            title=payload.title,
            authors=normalized_authors,
            abstract=normalize_optional_text(payload.abstract, max_length=20000),
            venue=normalize_optional_text(payload.venue, max_length=300),
            doi=normalized_doi,
            publication_date=normalize_optional_text(payload.publication_date, max_length=32),
            publication_year=payload.publication_year,
            source_provider=payload.source_provider,
            external_ids=dict(payload.external_ids or {}),
            is_open_access=payload.is_open_access,
            oa_status=normalize_optional_text(payload.oa_status, max_length=32),
            oa_url=normalize_optional_text(payload.oa_url, max_length=2000),
            source_url=normalize_optional_text(
                payload.source_url or doi_url(normalized_doi), max_length=2000
            ),
            license_note=normalize_optional_text(payload.license_note, max_length=200),
            license_url=normalize_optional_text(payload.license_url, max_length=2000),
            sha256=meta_sha256,
            ingest_status="metadata_only",
        )
        db.add(paper)
        await db.flush()
    else:
        # Enrich existing metadata record without clobbering existing fields
        if not paper.abstract and payload.abstract:
            paper.abstract = normalize_optional_text(payload.abstract, max_length=20000)
        if not paper.license_note and payload.license_note:
            paper.license_note = normalize_optional_text(payload.license_note, max_length=200)
        if not paper.license_url and payload.license_url:
            paper.license_url = normalize_optional_text(payload.license_url, max_length=2000)
        if payload.external_ids:
            merged_ids = dict(paper.external_ids or {})
            for k, v in payload.external_ids.items():
                if v and not merged_ids.get(k):
                    merged_ids[k] = v
            paper.external_ids = merged_ids

    link_res = await db.execute(
        select(ProjectPaper).where(
            ProjectPaper.project_id == project.id,
            ProjectPaper.paper_id == paper.id,
        )
    )
    existing_link = link_res.scalar_one_or_none()
    already_linked = existing_link is not None

    if existing_link is None:
        link = ProjectPaper(
            project_id=project.id,
            paper_id=paper.id,
            added_by=current_user.id,
            relevance_note=cleaned_note,
        )
        db.add(link)
        project.research_history = append_research_history(
            project.research_history,
            actor_id=current_user.id,
            event_type="paper.added",
            summary=f"Saved literature paper: {paper.title[:90]}",
            changed_fields=["project_papers"],
            details={"doi": paper.doi, "source_provider": paper.source_provider},
        )
        await db.flush()
    else:
        link = existing_link
        if cleaned_note is not None and cleaned_note != link.relevance_note:
            link.relevance_note = cleaned_note

    await db.commit()
    await db.refresh(paper)
    await db.refresh(link)

    record_audit_event(
        action="literature.project_paper_save",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="project_paper",
        resource_id=link.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=_to_project_paper_response(
            link,
            paper,
            already_in_project=already_linked,
            duplicate_paper_reused=reused_paper,
        ),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.delete(
    "/projects/{project_id}/papers/{paper_id}",
    response_model=ApiEnvelope[dict[str, str]],
)
async def remove_paper_from_project(
    project_id: UUID,
    paper_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[dict[str, str]]:
    """Remove a saved paper association from project_papers as project owner."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    link_res = await db.execute(
        select(ProjectPaper).where(
            ProjectPaper.project_id == project.id,
            ProjectPaper.paper_id == paper_id,
        )
    )
    link = link_res.scalar_one_or_none()
    if link is None:
        raise AppError(
            code="PROJECT_PAPER_NOT_FOUND",
            message="Saved paper link was not found in this project.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    await db.delete(link)
    project.research_history = append_research_history(
        project.research_history,
        actor_id=current_user.id,
        event_type="paper.removed",
        summary=f"Removed literature paper {paper_id} from project collection.",
        changed_fields=["project_papers"],
    )
    await db.commit()

    record_audit_event(
        action="literature.project_paper_remove",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="project_paper",
        resource_id=paper_id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data={"removed_paper_id": str(paper_id)},
        meta=ResponseMeta(request_id=_req_id(request)),
    )

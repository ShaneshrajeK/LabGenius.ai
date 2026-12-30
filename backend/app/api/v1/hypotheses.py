"""Authenticated Module 08 endpoints for evidence-grounded hypothesis generation, versioning, and approval."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit_event
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.logging import request_id_ctx
from app.core.rate_limit import enforce_api_rate_limit, extract_client_ip
from app.core.security import (
    authorize_project_owner,
    authorize_project_read,
    get_current_active_user,
)
from app.db.session import get_db_session
from app.models.literature import EvidenceReference
from app.models.research import Hypothesis, HypothesisVersion, User
from app.schemas.common import ApiEnvelope, ResponseMeta
from app.schemas.hypothesis import (
    EvidenceReferenceDetailResponse,
    HypothesisCreateManualRequest,
    HypothesisGenerateRequest,
    HypothesisResponse,
    HypothesisReviewRequest,
    HypothesisRevisionRequest,
    HypothesisVersionResponse,
)
from app.services.hypothesis.generator import HypothesisGenerationProvider, get_hypothesis_provider
from app.services.hypothesis.manager import HypothesisLifecycleService

router = APIRouter(
    tags=["hypotheses"],
    dependencies=[Depends(enforce_api_rate_limit)],
)


def _req_id(request: Request) -> str:
    return getattr(request.state, "request_id", request_id_ctx.get())


def get_hypothesis_provider_dep(
    settings: Settings = Depends(get_settings),
) -> HypothesisGenerationProvider:
    return get_hypothesis_provider(settings)


def _to_ref_response(ref: EvidenceReference) -> EvidenceReferenceDetailResponse:
    return EvidenceReferenceDetailResponse(
        id=ref.id,
        hypothesis_id=ref.hypothesis_id,
        hypothesis_version_id=ref.hypothesis_version_id,
        finding_id=ref.finding_id,
        reaction_id=ref.reaction_id,
        experiment_result_id=ref.experiment_result_id,
        target_type=ref.target_type,
        support_stance=ref.support_stance,
        rationale=ref.rationale,
        created_at=ref.created_at,
    )


def _to_version_response(
    ver: HypothesisVersion,
    refs: list[EvidenceReference],
) -> HypothesisVersionResponse:
    return HypothesisVersionResponse(
        id=ver.id,
        hypothesis_id=ver.hypothesis_id,
        version_number=ver.version_number,
        statement=ver.statement,
        falsification_criteria=ver.falsification_criteria,
        rationale=ver.rationale,
        independent_variables=list(ver.independent_variables or []),
        dependent_variables=list(ver.dependent_variables or []),
        supporting_evidence=list(ver.supporting_evidence or []),
        contradictory_evidence=list(ver.contradictory_evidence or []),
        direct_evidence_items=list(ver.direct_evidence_items or []),
        ai_interpretations=list(ver.ai_interpretations or []),
        assumptions=list(ver.assumptions or []),
        unverified_claims=list(ver.unverified_claims or []),
        proposed_validation_method=ver.proposed_validation_method,
        limitations=ver.limitations,
        generation_context=dict(ver.generation_context or {}),
        approval_status=ver.approval_status,
        reviewed_by=ver.reviewed_by,
        reviewed_at=ver.reviewed_at,
        review_note=ver.review_note,
        is_immutable=ver.is_immutable,
        evidence_type=ver.evidence_type.value,
        evidence_references=[_to_ref_response(r) for r in refs],
        created_by=ver.created_by,
        created_at=ver.created_at,
    )


async def _hydrate_hypothesis(
    db: AsyncSession,
    hypothesis: Hypothesis,
) -> HypothesisResponse:
    ver_res = await db.execute(
        select(HypothesisVersion).where(HypothesisVersion.hypothesis_id == hypothesis.id)
    )
    versions = sorted(list(ver_res.scalars().all()), key=lambda v: v.version_number)

    ref_res = await db.execute(
        select(EvidenceReference).where(EvidenceReference.hypothesis_id == hypothesis.id)
    )
    all_refs = list(ref_res.scalars().all())
    refs_by_version: dict[UUID | None, list[EvidenceReference]] = {}
    for ref in all_refs:
        refs_by_version.setdefault(ref.hypothesis_version_id, []).append(ref)

    return HypothesisResponse(
        id=hypothesis.id,
        project_id=hypothesis.project_id,
        question_id=hypothesis.question_id,
        created_by=hypothesis.created_by,
        title=hypothesis.title,
        status=hypothesis.status,
        current_version_number=hypothesis.current_version_number,
        approved_version_id=hypothesis.approved_version_id,
        evidence_type=hypothesis.evidence_type.value,
        versions=[
            _to_version_response(
                v,
                refs_by_version.get(v.id, []) or refs_by_version.get(None, []),
            )
            for v in versions
        ],
        created_at=hypothesis.created_at,
        updated_at=hypothesis.updated_at,
    )


async def _get_project_hypothesis_or_404(
    db: AsyncSession, *, project_id: UUID, hypothesis_id: UUID
) -> Hypothesis:
    res = await db.execute(
        select(Hypothesis).where(
            Hypothesis.id == hypothesis_id,
            Hypothesis.project_id == project_id,
        )
    )
    hyp = res.scalar_one_or_none()
    if hyp is None:
        raise AppError(
            code="HYPOTHESIS_NOT_FOUND",
            message="Hypothesis not found in this project.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return hyp


async def _get_hypothesis_version_or_404(
    db: AsyncSession, *, hypothesis_id: UUID, version_id: UUID
) -> HypothesisVersion:
    res = await db.execute(
        select(HypothesisVersion).where(
            HypothesisVersion.id == version_id,
            HypothesisVersion.hypothesis_id == hypothesis_id,
        )
    )
    ver = res.scalar_one_or_none()
    if ver is None:
        raise AppError(
            code="HYPOTHESIS_VERSION_NOT_FOUND",
            message="Hypothesis version not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return ver


@router.post(
    "/projects/{project_id}/hypotheses/generate",
    response_model=ApiEnvelope[HypothesisResponse],
    status_code=status.HTTP_201_CREATED,
)
async def generate_project_hypothesis(
    project_id: UUID,
    payload: HypothesisGenerateRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
    settings: Settings = Depends(get_settings),
    provider: HypothesisGenerationProvider = Depends(get_hypothesis_provider_dep),
) -> ApiEnvelope[HypothesisResponse]:
    """Generate a traceable, epistemically separated hypothesis using Gemini."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
        allow_workspace_researcher=True,
    )
    service = HypothesisLifecycleService(settings=settings, provider=provider)
    hyp, ver, refs = await service.generate_with_gemini(
        db, project=project, actor=current_user, payload=payload
    )
    await db.commit()
    record_audit_event(
        action="hypothesis.generate",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="hypothesis",
        resource_id=hyp.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=HypothesisResponse(
            id=hyp.id,
            project_id=hyp.project_id,
            question_id=hyp.question_id,
            created_by=hyp.created_by,
            title=hyp.title,
            status=hyp.status,
            current_version_number=hyp.current_version_number,
            approved_version_id=hyp.approved_version_id,
            evidence_type=hyp.evidence_type.value,
            versions=[_to_version_response(ver, refs)],
            created_at=hyp.created_at,
            updated_at=hyp.updated_at,
        ),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/projects/{project_id}/hypotheses",
    response_model=ApiEnvelope[HypothesisResponse],
    status_code=status.HTTP_201_CREATED,
)
async def create_manual_hypothesis(
    project_id: UUID,
    payload: HypothesisCreateManualRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
    settings: Settings = Depends(get_settings),
    provider: HypothesisGenerationProvider = Depends(get_hypothesis_provider_dep),
) -> ApiEnvelope[HypothesisResponse]:
    """Create a researcher-authored hypothesis anchored to traceable project evidence."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
        allow_workspace_researcher=True,
    )
    service = HypothesisLifecycleService(settings=settings, provider=provider)
    hyp, ver, refs = await service.create_manual_hypothesis(
        db, project=project, actor=current_user, payload=payload
    )
    await db.commit()
    return ApiEnvelope(
        data=HypothesisResponse(
            id=hyp.id,
            project_id=hyp.project_id,
            question_id=hyp.question_id,
            created_by=hyp.created_by,
            title=hyp.title,
            status=hyp.status,
            current_version_number=hyp.current_version_number,
            approved_version_id=hyp.approved_version_id,
            evidence_type=hyp.evidence_type.value,
            versions=[_to_version_response(ver, refs)],
            created_at=hyp.created_at,
            updated_at=hyp.updated_at,
        ),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.get(
    "/projects/{project_id}/hypotheses",
    response_model=ApiEnvelope[list[HypothesisResponse]],
)
async def list_project_hypotheses(
    project_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[list[HypothesisResponse]]:
    """List all hypotheses and immutable version histories for an authorized project."""
    project = await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    res = await db.execute(select(Hypothesis).where(Hypothesis.project_id == project.id))
    rows = sorted(list(res.scalars().all()), key=lambda h: h.updated_at, reverse=True)
    hydrated = [await _hydrate_hypothesis(db, hyp) for hyp in rows]
    return ApiEnvelope(data=hydrated, meta=ResponseMeta(request_id=_req_id(request)))


@router.get(
    "/projects/{project_id}/hypotheses/{hypothesis_id}",
    response_model=ApiEnvelope[HypothesisResponse],
)
async def get_project_hypothesis(
    project_id: UUID,
    hypothesis_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[HypothesisResponse]:
    """Retrieve a single hypothesis with all historical versions and evidence references."""
    project = await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    hyp = await _get_project_hypothesis_or_404(
        db, project_id=project.id, hypothesis_id=hypothesis_id
    )
    return ApiEnvelope(
        data=await _hydrate_hypothesis(db, hyp),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/projects/{project_id}/hypotheses/{hypothesis_id}/revisions",
    response_model=ApiEnvelope[HypothesisResponse],
    status_code=status.HTTP_201_CREATED,
)
async def create_hypothesis_revision(
    project_id: UUID,
    hypothesis_id: UUID,
    payload: HypothesisRevisionRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
    settings: Settings = Depends(get_settings),
    provider: HypothesisGenerationProvider = Depends(get_hypothesis_provider_dep),
) -> ApiEnvelope[HypothesisResponse]:
    """Create a new versioned hypothesis revision without altering approved historical versions."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
        allow_workspace_researcher=True,
    )
    hyp = await _get_project_hypothesis_or_404(
        db, project_id=project.id, hypothesis_id=hypothesis_id
    )
    service = HypothesisLifecycleService(settings=settings, provider=provider)
    await service.create_revision(
        db, project=project, hypothesis=hyp, actor=current_user, payload=payload
    )
    await db.commit()
    return ApiEnvelope(
        data=await _hydrate_hypothesis(db, hyp),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.patch(
    "/projects/{project_id}/hypotheses/{hypothesis_id}/versions/{version_id}",
    response_model=ApiEnvelope[HypothesisVersionResponse],
)
async def update_draft_hypothesis_version(
    project_id: UUID,
    hypothesis_id: UUID,
    version_id: UUID,
    payload: HypothesisRevisionRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
    settings: Settings = Depends(get_settings),
    provider: HypothesisGenerationProvider = Depends(get_hypothesis_provider_dep),
) -> ApiEnvelope[HypothesisVersionResponse]:
    """Update a mutable pending draft version; strictly rejects approved/immutable versions."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
        allow_workspace_researcher=True,
    )
    hyp = await _get_project_hypothesis_or_404(
        db, project_id=project.id, hypothesis_id=hypothesis_id
    )
    ver = await _get_hypothesis_version_or_404(
        db, hypothesis_id=hyp.id, version_id=version_id
    )
    service = HypothesisLifecycleService(settings=settings, provider=provider)
    updated_ver, refs = await service.update_draft_version(
        db, project=project, hypothesis=hyp, version=ver, payload=payload
    )
    await db.commit()
    return ApiEnvelope(
        data=_to_version_response(updated_ver, refs),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/projects/{project_id}/hypotheses/{hypothesis_id}/versions/{version_id}/review",
    response_model=ApiEnvelope[HypothesisResponse],
)
async def review_hypothesis_version(
    project_id: UUID,
    hypothesis_id: UUID,
    version_id: UUID,
    payload: HypothesisReviewRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
    settings: Settings = Depends(get_settings),
    provider: HypothesisGenerationProvider = Depends(get_hypothesis_provider_dep),
) -> ApiEnvelope[HypothesisResponse]:
    """Approve or reject a hypothesis version, locking it as an immutable historical record."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
        allow_workspace_researcher=True,
    )
    hyp = await _get_project_hypothesis_or_404(
        db, project_id=project.id, hypothesis_id=hypothesis_id
    )
    ver = await _get_hypothesis_version_or_404(
        db, hypothesis_id=hyp.id, version_id=version_id
    )
    service = HypothesisLifecycleService(settings=settings, provider=provider)
    await service.review_version(db, hypothesis=hyp, version=ver, actor=current_user, payload=payload)
    await db.commit()
    record_audit_event(
        action=f"hypothesis.version.{payload.decision}",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="hypothesis_version",
        resource_id=ver.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=await _hydrate_hypothesis(db, hyp),
        meta=ResponseMeta(request_id=_req_id(request)),
    )

"""Authenticated Module 06 endpoints for PDF upload, extraction jobs, chunks, and findings review."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_audit_event
from app.core.config import Settings, get_settings
from app.core.errors import AppError
from app.core.literature_utils import normalize_doi
from app.core.logging import request_id_ctx
from app.core.rate_limit import enforce_api_rate_limit, extract_client_ip
from app.core.schema_validation import append_research_history
from app.core.security import (
    AuthenticatedUser,
    authorize_project_owner,
    authorize_project_read,
    get_current_active_user,
    get_current_user,
)
from app.core.upload_security import validate_pdf_upload
from app.db.session import get_db_session
from app.models.enums import JobStatus
from app.models.literature import (
    DocumentChunk,
    DocumentJob,
    ExtractedFinding,
    Paper,
    ProjectPaper,
)
from app.models.research import User
from app.schemas.common import ApiEnvelope, ResponseMeta
from app.schemas.documents import (
    DocumentChunkResponse,
    DocumentJobResponse,
    ExtractedFindingResponse,
    FindingVerificationRequest,
    PDFUploadAndJobResponse,
    PDFUploadPaperSummary,
    TriggerExtractionRequest,
)
from app.services.documents.extractor import (
    ScientificExtractionProvider,
    get_extraction_provider,
)
from app.services.documents.pdf_parser import PDFParserProtocol, get_pdf_parser
from app.services.documents.pipeline import DocumentProcessingService
from app.services.documents.storage import DocumentStorageProtocol, get_storage_adapter

router = APIRouter(
    tags=["documents"],
    dependencies=[Depends(enforce_api_rate_limit)],
)


def _req_id(request: Request) -> str:
    return getattr(request.state, "request_id", request_id_ctx.get())


def get_storage_service_dep(settings: Settings = Depends(get_settings)) -> DocumentStorageProtocol:
    return get_storage_adapter(settings)


def get_pdf_parser_dep() -> PDFParserProtocol:
    return get_pdf_parser()


def get_extraction_provider_dep(
    settings: Settings = Depends(get_settings),
) -> ScientificExtractionProvider:
    return get_extraction_provider(settings)


def _to_job_response(job: DocumentJob, *, duplicate_reused: bool = False) -> DocumentJobResponse:
    status_val = job.status.value if hasattr(job.status, "value") else str(job.status)
    return DocumentJobResponse(
        id=job.id,
        project_id=job.project_id,
        paper_id=job.paper_id,
        created_by=job.created_by,
        job_type=job.job_type,
        idempotency_key=job.idempotency_key,
        status=status_val,
        parser_engine=job.parser_engine,
        attempt=job.attempt,
        max_attempts=job.max_attempts,
        progress_pct=job.progress_pct,
        checkpoint=dict(job.checkpoint or {}),
        error_detail=dict(job.error_detail) if job.error_detail else None,
        started_at=job.started_at,
        completed_at=job.completed_at,
        created_at=job.created_at,
        updated_at=job.updated_at,
        duplicate_reused=duplicate_reused,
    )


def _to_finding_response(row: ExtractedFinding) -> ExtractedFindingResponse:
    structured = dict(row.structured_data or {})
    ev_type = row.evidence_type.value if hasattr(row.evidence_type, "value") else str(row.evidence_type)
    is_interp = bool(structured.get("is_ai_interpretation") or row.category == "ai_interpretation")
    return ExtractedFindingResponse(
        id=row.id,
        project_id=row.project_id,
        paper_id=row.paper_id,
        chunk_id=row.chunk_id,
        job_id=row.job_id,
        category=row.category,
        page_num=row.page_num,
        section_title=row.section_title,
        evidence_text=row.evidence_text,
        extracted_value=row.extracted_value,
        unit=row.unit,
        uncertainty_note=row.uncertainty_note,
        finding_text=row.finding_text,
        structured_data=structured,
        evidence_type=ev_type,
        is_ai_interpretation=is_interp,
        confidence=float(row.confidence) if row.confidence is not None else None,
        verification_status=row.verification_status,
        verification_note=row.verification_note,
        verified_by=row.verified_by,
        verified_at=row.verified_at,
        created_at=row.created_at,
    )


@router.post(
    "/projects/{project_id}/documents/upload",
    status_code=status.HTTP_201_CREATED,
    response_model=ApiEnvelope[PDFUploadAndJobResponse],
)
async def upload_project_pdf(
    project_id: UUID,
    request: Request,
    file: UploadFile = File(...),
    title: str | None = Form(default=None, max_length=500),
    doi: str | None = Form(default=None, max_length=256),
    idempotency_key: str | None = Form(default=None, max_length=128),
    process_immediately: bool = Form(default=True),
    force_reprocess: bool = Form(default=False),
    auth_user: AuthenticatedUser = Depends(get_current_user),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
    settings: Settings = Depends(get_settings),
    storage: DocumentStorageProtocol = Depends(get_storage_service_dep),
    parser: PDFParserProtocol = Depends(get_pdf_parser_dep),
    extractor: ScientificExtractionProvider = Depends(get_extraction_provider_dep),
) -> ApiEnvelope[PDFUploadAndJobResponse]:
    """Validate and upload a researcher PDF to private Storage and run/queue extraction."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
        allow_workspace_researcher=True,
    )

    normalized_doi: str | None = None
    if doi and doi.strip():
        normalized_doi = normalize_doi(doi)
        if normalized_doi is None:
            raise AppError(
                code="INVALID_DOI",
                message="Provided DOI could not be normalized to a valid DOI identifier.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            )

    # Read up to max_upload_size_bytes + 1 so oversized payloads fail early without unbounded buffering
    raw_bytes = await file.read(settings.max_upload_size_bytes + 1)
    validated = validate_pdf_upload(
        filename=file.filename or "",
        content_type=file.content_type,
        payload=raw_bytes,
        project_id=project.id,
        max_size_bytes=settings.max_upload_size_bytes,
    )

    pipeline = DocumentProcessingService(
        settings=settings,
        storage=storage,
        parser=parser,
        extractor=extractor,
    )
    paper, job, dup_paper, dup_job, findings_created = await pipeline.process_uploaded_pdf(
        db,
        project=project,
        actor=current_user,
        access_token=auth_user.raw_token,
        filename=validated.sanitized_filename,
        mime_type=validated.mime_type,
        payload=raw_bytes,
        sha256=validated.sha256,
        title=title,
        doi=normalized_doi,
        idempotency_key=idempotency_key,
        process_immediately=process_immediately,
        force_reprocess=force_reprocess,
    )

    record_audit_event(
        action="documents.pdf_upload",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="document_job",
        resource_id=job.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(
        data=PDFUploadAndJobResponse(
            paper=PDFUploadPaperSummary(
                paper_id=paper.id,
                project_id=project.id,
                title=paper.title,
                doi=paper.doi,
                storage_path=paper.storage_path,
                mime_type=paper.mime_type,
                file_size_bytes=paper.file_size_bytes,
                sha256=paper.sha256,
                page_count=paper.page_count,
                ocr_status=paper.ocr_status,
                ingest_status=paper.ingest_status,
                duplicate_paper_reused=dup_paper,
            ),
            job=_to_job_response(job, duplicate_reused=dup_job),
            findings_created=findings_created,
        ),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.post(
    "/projects/{project_id}/papers/{paper_id}/extract",
    response_model=ApiEnvelope[DocumentJobResponse],
)
async def trigger_paper_extraction(
    project_id: UUID,
    paper_id: UUID,
    request: Request,
    payload: TriggerExtractionRequest | None = None,
    auth_user: AuthenticatedUser = Depends(get_current_user),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
    settings: Settings = Depends(get_settings),
    storage: DocumentStorageProtocol = Depends(get_storage_service_dep),
    parser: PDFParserProtocol = Depends(get_pdf_parser_dep),
    extractor: ScientificExtractionProvider = Depends(get_extraction_provider_dep),
) -> ApiEnvelope[DocumentJobResponse]:
    """Start or idempotently reuse extraction for a stored project PDF."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
        allow_workspace_researcher=True,
    )
    req_body = payload or TriggerExtractionRequest()

    link_res = await db.execute(
        select(ProjectPaper).where(
            ProjectPaper.project_id == project.id,
            ProjectPaper.paper_id == paper_id,
        )
    )
    if link_res.scalar_one_or_none() is None:
        raise AppError(
            code="PROJECT_PAPER_NOT_FOUND",
            message="Paper is not attached to this research project.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    paper_res = await db.execute(select(Paper).where(Paper.id == paper_id))
    paper = paper_res.scalar_one_or_none()
    if paper is None or not paper.storage_path:
        raise AppError(
            code="PDF_STORAGE_MISSING",
            message="Paper does not have an uploaded PDF file in Supabase Storage.",
            status_code=status.HTTP_409_CONFLICT,
        )

    resolved_key = (req_body.idempotency_key or f"pdf-extract:{paper.sha256}").strip()[:128]
    job_res = await db.execute(
        select(DocumentJob).where(
            DocumentJob.project_id == project.id,
            DocumentJob.paper_id == paper.id,
            DocumentJob.idempotency_key == resolved_key,
        )
    )
    job = job_res.scalar_one_or_none()
    if job is not None and not req_body.force_reprocess:
        if job.status in (JobStatus.QUEUED, JobStatus.RUNNING, JobStatus.SUCCEEDED, JobStatus.RETRY_WAIT):
            await db.commit()
            return ApiEnvelope(
                data=_to_job_response(job, duplicate_reused=True),
                meta=ResponseMeta(request_id=_req_id(request)),
            )

    if job is None:
        job = DocumentJob(
            project_id=project.id,
            paper_id=paper.id,
            created_by=current_user.id,
            job_type="pdf_scientific_extraction",
            idempotency_key=resolved_key,
            status=JobStatus.QUEUED,
            parser_engine=parser.parser_engine,
            attempt=0,
            max_attempts=settings.pdf_job_max_attempts,
            progress_pct=15,
            checkpoint={
                "stage": "uploaded_to_storage",
                "storage_path": paper.storage_path,
                "ocr_supported": False,
                "batches_completed": 0,
                "batches_total": 0,
                "findings_count": 0,
            },
        )
        db.add(job)
        await db.flush()
    else:
        job.status = JobStatus.QUEUED
        job.attempt = 0
        job.error_detail = None
        job.completed_at = None
        job.progress_pct = 15
        job.checkpoint = {
            "stage": "uploaded_to_storage",
            "storage_path": paper.storage_path,
            "ocr_supported": False,
            "batches_completed": 0,
            "batches_total": 0,
            "findings_count": 0,
        }
        await db.flush()

    pipeline = DocumentProcessingService(
        settings=settings,
        storage=storage,
        parser=parser,
        extractor=extractor,
    )
    await pipeline.run_job(
        db,
        job=job,
        paper=paper,
        project=project,
        actor=current_user,
        access_token=auth_user.raw_token,
        clear_existing_findings=req_body.force_reprocess,
    )
    await db.refresh(job)
    return ApiEnvelope(
        data=_to_job_response(job, duplicate_reused=False),
        meta=ResponseMeta(request_id=_req_id(request)),
    )


@router.get(
    "/projects/{project_id}/documents/jobs",
    response_model=ApiEnvelope[list[DocumentJobResponse]],
)
async def list_document_jobs(
    project_id: UUID,
    request: Request,
    paper_id: UUID | None = Query(default=None),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[list[DocumentJobResponse]]:
    """List document processing jobs and progress checkpoints for a project."""
    await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    stmt = select(DocumentJob).where(DocumentJob.project_id == project_id)
    if paper_id is not None:
        stmt = stmt.where(DocumentJob.paper_id == paper_id)
    stmt = stmt.order_by(DocumentJob.created_at.desc())
    res = await db.execute(stmt)
    jobs = [_to_job_response(row) for row in res.scalars().all()]
    await db.commit()
    return ApiEnvelope(data=jobs, meta=ResponseMeta(request_id=_req_id(request)))


@router.get(
    "/projects/{project_id}/documents/jobs/{job_id}",
    response_model=ApiEnvelope[DocumentJobResponse],
)
async def get_document_job(
    project_id: UUID,
    job_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[DocumentJobResponse]:
    """Retrieve a single document job's status, checkpoint, and diagnostics."""
    await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    res = await db.execute(
        select(DocumentJob).where(
            DocumentJob.id == job_id,
            DocumentJob.project_id == project_id,
        )
    )
    job = res.scalar_one_or_none()
    if job is None:
        raise AppError(
            code="DOCUMENT_JOB_NOT_FOUND",
            message="Document processing job was not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    await db.commit()
    return ApiEnvelope(data=_to_job_response(job), meta=ResponseMeta(request_id=_req_id(request)))


@router.post(
    "/projects/{project_id}/documents/jobs/{job_id}/retry",
    response_model=ApiEnvelope[DocumentJobResponse],
)
async def retry_document_job(
    project_id: UUID,
    job_id: UUID,
    request: Request,
    auth_user: AuthenticatedUser = Depends(get_current_user),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
    settings: Settings = Depends(get_settings),
    storage: DocumentStorageProtocol = Depends(get_storage_service_dep),
    parser: PDFParserProtocol = Depends(get_pdf_parser_dep),
    extractor: ScientificExtractionProvider = Depends(get_extraction_provider_dep),
) -> ApiEnvelope[DocumentJobResponse]:
    """Resume a failed or retry_wait document job from its last checkpoint."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
        allow_workspace_researcher=True,
    )
    res = await db.execute(
        select(DocumentJob).where(
            DocumentJob.id == job_id,
            DocumentJob.project_id == project_id,
        )
    )
    job = res.scalar_one_or_none()
    if job is None:
        raise AppError(
            code="DOCUMENT_JOB_NOT_FOUND",
            message="Document processing job was not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    if job.status == JobStatus.SUCCEEDED:
        await db.commit()
        return ApiEnvelope(
            data=_to_job_response(job, duplicate_reused=True),
            meta=ResponseMeta(request_id=_req_id(request)),
        )
    if job.status == JobStatus.FAILED and job.error_detail and job.error_detail.get("retryable") is False:
        raise AppError(
            code="JOB_NOT_RETRYABLE",
            message=str(job.error_detail.get("message") or "Job failed with a non-retryable PDF error."),
            status_code=status.HTTP_409_CONFLICT,
            details=dict(job.error_detail),
        )

    paper_res = await db.execute(select(Paper).where(Paper.id == job.paper_id))
    paper = paper_res.scalar_one_or_none()
    if paper is None:
        raise AppError(
            code="PAPER_NOT_FOUND",
            message="Associated paper record could not be found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    pipeline = DocumentProcessingService(
        settings=settings,
        storage=storage,
        parser=parser,
        extractor=extractor,
    )
    await pipeline.run_job(
        db,
        job=job,
        paper=paper,
        project=project,
        actor=current_user,
        access_token=auth_user.raw_token,
    )
    await db.refresh(job)
    return ApiEnvelope(data=_to_job_response(job), meta=ResponseMeta(request_id=_req_id(request)))


@router.get(
    "/projects/{project_id}/papers/{paper_id}/chunks",
    response_model=ApiEnvelope[list[DocumentChunkResponse]],
)
async def list_paper_chunks(
    project_id: UUID,
    paper_id: UUID,
    request: Request,
    page_num: int | None = Query(default=None, ge=1),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[list[DocumentChunkResponse]]:
    """Retrieve page-anchored parsed document chunks for evidence inspection."""
    await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    link_res = await db.execute(
        select(ProjectPaper).where(
            ProjectPaper.project_id == project_id,
            ProjectPaper.paper_id == paper_id,
        )
    )
    if link_res.scalar_one_or_none() is None:
        raise AppError(
            code="PROJECT_PAPER_NOT_FOUND",
            message="Paper is not attached to this research project.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    stmt = select(DocumentChunk).where(DocumentChunk.paper_id == paper_id)
    if page_num is not None:
        stmt = stmt.where(DocumentChunk.page_num == page_num)
    stmt = stmt.order_by(DocumentChunk.chunk_index.asc())
    res = await db.execute(stmt)
    chunks = [
        DocumentChunkResponse(
            id=c.id,
            paper_id=c.paper_id,
            page_num=c.page_num,
            chunk_index=c.chunk_index,
            section_title=c.section_title,
            content=c.content,
            token_count=c.token_count,
            created_at=c.created_at,
        )
        for c in res.scalars().all()
    ]
    await db.commit()
    return ApiEnvelope(data=chunks, meta=ResponseMeta(request_id=_req_id(request)))


@router.get(
    "/projects/{project_id}/findings",
    response_model=ApiEnvelope[list[ExtractedFindingResponse]],
)
async def list_project_findings(
    project_id: UUID,
    request: Request,
    paper_id: UUID | None = Query(default=None),
    category: str | None = Query(default=None, max_length=48),
    verification_status: str | None = Query(default=None, max_length=32),
    page_num: int | None = Query(default=None, ge=1),
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[list[ExtractedFindingResponse]]:
    """List extracted scientific findings with page/section/evidence provenance."""
    await authorize_project_read(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
    )
    stmt = select(ExtractedFinding).where(ExtractedFinding.project_id == project_id)
    if paper_id is not None:
        stmt = stmt.where(ExtractedFinding.paper_id == paper_id)
    if category is not None:
        stmt = stmt.where(ExtractedFinding.category == category)
    if verification_status is not None:
        stmt = stmt.where(ExtractedFinding.verification_status == verification_status)
    if page_num is not None:
        stmt = stmt.where(ExtractedFinding.page_num == page_num)
    stmt = stmt.order_by(ExtractedFinding.page_num.asc(), ExtractedFinding.created_at.asc())
    res = await db.execute(stmt)
    items = [_to_finding_response(row) for row in res.scalars().all()]
    await db.commit()
    return ApiEnvelope(data=items, meta=ResponseMeta(request_id=_req_id(request)))


@router.patch(
    "/projects/{project_id}/findings/{finding_id}/verify",
    response_model=ApiEnvelope[ExtractedFindingResponse],
)
async def verify_extracted_finding(
    project_id: UUID,
    finding_id: UUID,
    payload: FindingVerificationRequest,
    request: Request,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> ApiEnvelope[ExtractedFindingResponse]:
    """Approve, reject, or reset verification on an extracted finding with provenance audit."""
    project = await authorize_project_owner(
        db,
        project_id=project_id,
        actor=current_user,
        client_ip=extract_client_ip(request),
        allow_workspace_researcher=True,
    )
    res = await db.execute(
        select(ExtractedFinding).where(
            ExtractedFinding.id == finding_id,
            ExtractedFinding.project_id == project.id,
        )
    )
    finding = res.scalar_one_or_none()
    if finding is None:
        raise AppError(
            code="FINDING_NOT_FOUND",
            message="Extracted finding was not found in this project.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    finding.verification_status = payload.verification_status
    finding.verification_note = payload.verification_note
    if payload.corrected_value is not None:
        finding.extracted_value = payload.corrected_value
    if payload.corrected_unit is not None:
        finding.unit = payload.corrected_unit if finding.extracted_value is not None else None

    if payload.verification_status == "pending":
        finding.verified_by = None
        finding.verified_at = None
    else:
        finding.verified_by = current_user.id
        finding.verified_at = datetime.now(tz=UTC)

    # Maintain strict boundary: AI interpretations stay ai_interpreted
    structured = dict(finding.structured_data or {})
    if payload.verification_status == "approved" and not structured.get("is_ai_interpretation"):
        structured["claim_nature"] = "verified_literature_claim"
    finding.structured_data = structured

    project.research_history = append_research_history(
        project.research_history,
        actor_id=current_user.id,
        event_type=f"finding.{payload.verification_status}",
        summary=f"Marked finding ({finding.category}) as {payload.verification_status}.",
        changed_fields=["extracted_findings"],
        details={"finding_id": str(finding.id), "page_num": finding.page_num},
    )

    await db.commit()
    await db.refresh(finding)

    record_audit_event(
        action="documents.finding_verify",
        outcome="success",
        actor_user_id=current_user.id,
        resource_type="extracted_finding",
        resource_id=finding.id,
        client_ip=extract_client_ip(request),
    )
    return ApiEnvelope(data=_to_finding_response(finding), meta=ResponseMeta(request_id=_req_id(request)))

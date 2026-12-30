"""FastAPI v1 routes for Module 11 LangGraph Research Workflow & Report Generation."""

from __future__ import annotations

import json
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.db.session import get_db_session
from app.dependencies.auth import AuthenticatedUser, get_current_user
from app.models.enums import JobStatus
from app.models.research import BackgroundJob, ResearchReport
from app.schemas.workflow import (
    GenerateReportRequest,
    ResearchReportResponse,
    WorkflowApprovalRequest,
    WorkflowJobResponse,
    WorkflowResumeRequest,
    WorkflowStartRequest,
)
from app.services.project_service import get_owned_project
from app.services.workflow.orchestrator import (
    INFRASTRUCTURE_NOTICE,
    WorkflowOrchestrator,
    generate_project_report,
    to_approval_queue_items,
)

router = APIRouter(tags=["workflows-reports"])
_orchestrator = WorkflowOrchestrator()


def _to_job_response(job: BackgroundJob, *, duplicate_reused: bool = False) -> WorkflowJobResponse:
    ckpt = dict(job.checkpoint or {})
    return WorkflowJobResponse(
        id=job.id,
        project_id=job.project_id,
        created_by=job.created_by,
        job_type=job.job_type,
        idempotency_key=job.idempotency_key,
        status=job.status.value if hasattr(job.status, "value") else str(job.status),
        priority=job.priority,
        attempt=job.attempt,
        max_attempts=job.max_attempts,
        progress_pct=job.progress_pct,
        current_stage=job.current_stage,
        checkpoint_ref=job.checkpoint_ref,
        workflow_thread_id=job.workflow_thread_id,
        pause_requested=job.pause_requested,
        cancel_requested=job.cancel_requested,
        lease_owner=job.lease_owner,
        lease_expires_at=job.lease_expires_at,
        next_run_at=job.next_run_at,
        checkpoint=ckpt,
        result_refs=dict(job.result_refs or {}),
        error_detail=dict(job.error_detail) if job.error_detail else None,
        pending_approvals=to_approval_queue_items(job),
        completed_nodes=list(ckpt.get("completed_nodes") or []),
        node_history=list(ckpt.get("node_history") or []),
        infrastructure_notice=INFRASTRUCTURE_NOTICE,
        duplicate_reused=duplicate_reused,
        started_at=job.started_at,
        completed_at=job.completed_at,
        created_at=job.created_at,
        updated_at=job.updated_at,
    )


def _to_report_response(report: ResearchReport) -> ResearchReportResponse:
    return ResearchReportResponse(
        id=report.id,
        project_id=report.project_id,
        created_by=report.created_by,
        background_job_id=report.background_job_id,
        title=report.title,
        report_markdown=report.report_markdown,
        report_sha256=report.report_sha256,
        dataset_version_ids=list(report.dataset_version_ids or []),
        model_version_ids=list(report.model_version_ids or []),
        optimization_run_ids=list(report.optimization_run_ids or []),
        provenance_manifest=dict(report.provenance_manifest or {}),
        evidence_summary=dict(report.evidence_summary or {}),
        structured_sections=dict(report.structured_sections or {}),
        limitations=list(report.limitations or []),
        uncertainties=list(report.uncertainties or []),
        created_at=report.created_at,
    )


async def _get_project_job(
    session: AsyncSession,
    *,
    project_id: UUID,
    job_id: UUID,
) -> BackgroundJob:
    res = await session.execute(select(BackgroundJob).where(BackgroundJob.id == job_id))
    job = res.scalar_one_or_none()
    if job is None or job.project_id != project_id:
        raise AppError(
            code="WORKFLOW_JOB_NOT_FOUND",
            message="Workflow job not found in this project.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return job


async def _get_project_report(
    session: AsyncSession,
    *,
    project_id: UUID,
    report_id: UUID,
) -> ResearchReport:
    res = await session.execute(select(ResearchReport).where(ResearchReport.id == report_id))
    report = res.scalar_one_or_none()
    if report is None or report.project_id != project_id:
        raise AppError(
            code="RESEARCH_REPORT_NOT_FOUND",
            message="Research report not found in this project.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return report


@router.post(
    "/projects/{project_id}/workflows/start",
    response_model=WorkflowJobResponse,
    status_code=status.HTTP_201_CREATED,
)
async def start_project_workflow(
    project_id: UUID,
    payload: WorkflowStartRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> WorkflowJobResponse:
    project = await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    job, reused = await _orchestrator.start_workflow(
        session,
        project=project,
        actor_id=user.user_id,
        payload=payload,
    )
    return _to_job_response(job, duplicate_reused=reused)


@router.get("/projects/{project_id}/workflows/jobs", response_model=list[WorkflowJobResponse])
async def list_project_workflow_jobs(
    project_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> list[WorkflowJobResponse]:
    await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    res = await session.execute(
        select(BackgroundJob)
        .where(BackgroundJob.project_id == project_id)
        .order_by(BackgroundJob.created_at.desc())
    )
    return [_to_job_response(j) for j in res.scalars().all()]


@router.get("/projects/{project_id}/workflows/jobs/{job_id}", response_model=WorkflowJobResponse)
async def get_project_workflow_job(
    project_id: UUID,
    job_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> WorkflowJobResponse:
    await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    job = await _get_project_job(session, project_id=project_id, job_id=job_id)
    return _to_job_response(job)


@router.post("/projects/{project_id}/workflows/jobs/{job_id}/pause", response_model=WorkflowJobResponse)
async def pause_project_workflow_job(
    project_id: UUID,
    job_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> WorkflowJobResponse:
    await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    job = await _get_project_job(session, project_id=project_id, job_id=job_id)
    updated = await _orchestrator.pause_job(session, job=job)
    return _to_job_response(updated)


@router.post("/projects/{project_id}/workflows/jobs/{job_id}/resume", response_model=WorkflowJobResponse)
async def resume_project_workflow_job(
    project_id: UUID,
    job_id: UUID,
    payload: WorkflowResumeRequest | None = None,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> WorkflowJobResponse:
    project = await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    job = await _get_project_job(session, project_id=project_id, job_id=job_id)
    updated = await _orchestrator.resume_job(
        session,
        project=project,
        actor_id=user.user_id,
        job=job,
        payload=payload or WorkflowResumeRequest(),
    )
    return _to_job_response(updated)


@router.post("/projects/{project_id}/workflows/jobs/{job_id}/retry", response_model=WorkflowJobResponse)
async def retry_project_workflow_job(
    project_id: UUID,
    job_id: UUID,
    payload: WorkflowResumeRequest | None = None,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> WorkflowJobResponse:
    project = await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    job = await _get_project_job(session, project_id=project_id, job_id=job_id)
    if job.status not in (JobStatus.RETRY_WAIT, JobStatus.FAILED, JobStatus.QUEUED):
        raise AppError(
            code="WORKFLOW_RETRY_INVALID_STATE",
            message=f"Retry requires 'retry_wait', 'failed', or 'queued' status (got '{job.status.value}').",
            status_code=status.HTTP_409_CONFLICT,
        )
    req = payload or WorkflowResumeRequest(reclaim_stale_lease=True)
    req.reclaim_stale_lease = True
    updated = await _orchestrator.resume_job(
        session,
        project=project,
        actor_id=user.user_id,
        job=job,
        payload=req,
    )
    return _to_job_response(updated)


@router.post("/projects/{project_id}/workflows/jobs/{job_id}/cancel", response_model=WorkflowJobResponse)
async def cancel_project_workflow_job(
    project_id: UUID,
    job_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> WorkflowJobResponse:
    await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    job = await _get_project_job(session, project_id=project_id, job_id=job_id)
    updated = await _orchestrator.cancel_job(session, job=job)
    return _to_job_response(updated)


@router.post("/projects/{project_id}/workflows/jobs/{job_id}/approve", response_model=WorkflowJobResponse)
async def approve_project_workflow_item(
    project_id: UUID,
    job_id: UUID,
    payload: WorkflowApprovalRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> WorkflowJobResponse:
    project = await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    job = await _get_project_job(session, project_id=project_id, job_id=job_id)
    updated = await _orchestrator.submit_approval(
        session,
        project=project,
        actor_id=user.user_id,
        job=job,
        payload=payload,
    )
    return _to_job_response(updated)


@router.post(
    "/projects/{project_id}/reports/generate",
    response_model=ResearchReportResponse,
    status_code=status.HTTP_201_CREATED,
)
async def generate_project_research_report(
    project_id: UUID,
    payload: GenerateReportRequest | None = None,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> ResearchReportResponse:
    project = await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    if payload and payload.background_job_id is not None:
        await _get_project_job(session, project_id=project_id, job_id=payload.background_job_id)
    report = await generate_project_report(
        session,
        project=project,
        actor_id=user.user_id,
        payload=payload,
    )
    return _to_report_response(report)


@router.get("/projects/{project_id}/reports", response_model=list[ResearchReportResponse])
async def list_project_research_reports(
    project_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> list[ResearchReportResponse]:
    await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    res = await session.execute(
        select(ResearchReport)
        .where(ResearchReport.project_id == project_id)
        .order_by(ResearchReport.created_at.desc())
    )
    return [_to_report_response(r) for r in res.scalars().all()]


@router.get("/projects/{project_id}/reports/{report_id}", response_model=ResearchReportResponse)
async def get_project_research_report(
    project_id: UUID,
    report_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> ResearchReportResponse:
    await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    report = await _get_project_report(session, project_id=project_id, report_id=report_id)
    return _to_report_response(report)


@router.get("/projects/{project_id}/reports/{report_id}/export")
async def export_project_research_report(
    project_id: UUID,
    report_id: UUID,
    format: Literal["markdown", "json"] = Query(default="markdown"),
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_db_session),
) -> Response:
    await get_owned_project(session, project_id=project_id, user_id=user.user_id)
    report = await _get_project_report(session, project_id=project_id, report_id=report_id)
    slug = f"labgenius-report-{str(report.id)[:8]}"
    if format == "json":
        payload = _to_report_response(report).model_dump(mode="json")
        return Response(
            content=json.dumps(payload, indent=2, sort_keys=True),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{slug}.json"'},
        )
    return Response(
        content=report.report_markdown,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{slug}.md"'},
    )

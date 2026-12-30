"""Pydantic v2 schemas for Module 11 LangGraph Research Workflow & Report Generation."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field

WorkflowApprovalDecision = Literal["approved", "rejected"]
ApprovalItemType = Literal["hypothesis", "extraction_correction", "recommendation"]


class WorkflowStartRequest(BaseModel):
    idempotency_key: str = Field(min_length=4, max_length=120)
    dataset_version_id: UUID | None = None
    question_id: UUID | None = None
    budget_iters: int = Field(default=3, ge=1, le=15)
    xi: float = Field(default=0.01, ge=0.0, le=10.0)
    random_seed: int = Field(default=42, ge=0, le=2147483647)
    max_nodes_per_invocation: int = Field(default=15, ge=1, le=30)
    max_attempts: int = Field(default=3, ge=1, le=10)
    loop_retrain_if_observed: bool = False
    inject_transient_failure_once: str | None = Field(default=None, max_length=64)
    auto_draft_hypothesis: bool = True


class WorkflowResumeRequest(BaseModel):
    max_nodes_per_invocation: int = Field(default=15, ge=1, le=30)
    reclaim_stale_lease: bool = True


class WorkflowApprovalRequest(BaseModel):
    item_type: ApprovalItemType
    item_id: UUID
    decision: WorkflowApprovalDecision
    note: str | None = Field(default=None, max_length=1000)
    corrected_value: str | None = Field(default=None, max_length=255)
    corrected_unit: str | None = Field(default=None, max_length=64)
    observed_experiment_result_id: UUID | None = None
    actual_observed_value: float | None = None
    auto_resume: bool = False


class ApprovalQueueItem(BaseModel):
    gate: str
    item_type: ApprovalItemType
    item_id: str
    title: str
    summary: str
    status: str
    evidence_type: str
    metadata: dict[str, Any] = Field(default_factory=dict)


class WorkflowJobResponse(BaseModel):
    id: UUID
    project_id: UUID | None
    created_by: UUID | None
    job_type: str
    idempotency_key: str
    status: str
    priority: int
    attempt: int
    max_attempts: int
    progress_pct: int
    current_stage: str | None
    checkpoint_ref: str | None
    workflow_thread_id: str | None
    pause_requested: bool
    cancel_requested: bool
    lease_owner: str | None
    lease_expires_at: datetime | None
    next_run_at: datetime
    checkpoint: dict[str, Any]
    result_refs: dict[str, Any]
    error_detail: dict[str, Any] | None
    pending_approvals: list[ApprovalQueueItem] = Field(default_factory=list)
    completed_nodes: list[str] = Field(default_factory=list)
    node_history: list[dict[str, Any]] = Field(default_factory=list)
    infrastructure_notice: str
    duplicate_reused: bool = False
    started_at: datetime | None
    completed_at: datetime | None
    created_at: datetime
    updated_at: datetime


class GenerateReportRequest(BaseModel):
    background_job_id: UUID | None = None
    title: str | None = Field(default=None, min_length=3, max_length=240)
    extra_limitations: list[str] = Field(default_factory=list)
    extra_uncertainties: list[str] = Field(default_factory=list)


class ResearchReportResponse(BaseModel):
    id: UUID
    project_id: UUID
    created_by: UUID
    background_job_id: UUID | None
    title: str
    report_markdown: str
    report_sha256: str | None
    dataset_version_ids: list[str]
    model_version_ids: list[str]
    optimization_run_ids: list[str]
    provenance_manifest: dict[str, Any]
    evidence_summary: dict[str, Any]
    structured_sections: dict[str, Any]
    limitations: list[str]
    uncertainties: list[str]
    created_at: datetime

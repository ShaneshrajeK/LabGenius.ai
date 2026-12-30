"""Module 11 LangGraph Research Workflow & Report Generation additive schema extensions.

Revision ID: 0010_module_11_workflow_reports
Revises: 0009_module_10_modeling_optimization
Create Date: 2026-12-27
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0010_module_11_workflow_reports"
down_revision: str | None = "0009_module_10_modeling_optimization"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 1. Extend background_jobs for persistent LangGraph checkpoints, stage tracking, pause/cancel & leases
    op.add_column(
        "background_jobs",
        sa.Column("progress_pct", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "background_jobs",
        sa.Column("current_stage", sa.String(64), nullable=True),
    )
    op.add_column(
        "background_jobs",
        sa.Column("checkpoint_ref", sa.String(128), nullable=True),
    )
    op.add_column(
        "background_jobs",
        sa.Column("workflow_thread_id", sa.String(128), nullable=True),
    )
    op.add_column(
        "background_jobs",
        sa.Column("pause_requested", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column(
        "background_jobs",
        sa.Column("cancel_requested", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column(
        "background_jobs",
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "background_jobs",
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "background_jobs",
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_background_jobs_workflow_thread_id", "background_jobs", ["workflow_thread_id"])

    # 2. Extend research_reports with dataset/model provenance IDs, reproducible digest, and epistemic sections
    op.add_column(
        "research_reports",
        sa.Column(
            "background_job_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("background_jobs.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "research_reports",
        sa.Column("report_sha256", sa.String(64), nullable=True),
    )
    op.add_column(
        "research_reports",
        sa.Column(
            "dataset_version_ids",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "research_reports",
        sa.Column(
            "model_version_ids",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "research_reports",
        sa.Column(
            "optimization_run_ids",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "research_reports",
        sa.Column(
            "structured_sections",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "research_reports",
        sa.Column(
            "limitations",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "research_reports",
        sa.Column(
            "uncertainties",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.create_index("ix_research_reports_background_job_id", "research_reports", ["background_job_id"])


def downgrade() -> None:
    op.drop_index("ix_research_reports_background_job_id", table_name="research_reports")
    for col in (
        "uncertainties",
        "limitations",
        "structured_sections",
        "optimization_run_ids",
        "model_version_ids",
        "dataset_version_ids",
        "report_sha256",
        "background_job_id",
    ):
        op.drop_column("research_reports", col)

    op.drop_index("ix_background_jobs_workflow_thread_id", table_name="background_jobs")
    for col in (
        "updated_at",
        "completed_at",
        "started_at",
        "cancel_requested",
        "pause_requested",
        "workflow_thread_id",
        "checkpoint_ref",
        "current_stage",
        "progress_pct",
    ):
        op.drop_column("background_jobs", col)

"""Module 06 PDF Processing & Scientific Information Extraction schema extensions.

Revision ID: 0005_module_06_pdf_extraction
Revises: 0004_module_05_literature
Create Date: 2026-12-27
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0005_module_06_pdf_extraction"
down_revision: str | None = "0004_module_05_literature"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("papers", sa.Column("page_count", sa.Integer(), nullable=True))
    op.add_column("papers", sa.Column("ocr_status", sa.String(48), nullable=True))

    op.add_column(
        "document_jobs",
        sa.Column(
            "idempotency_key",
            sa.String(128),
            nullable=False,
            server_default=sa.text("''"),
        ),
    )
    op.add_column(
        "document_jobs",
        sa.Column("max_attempts", sa.Integer(), nullable=False, server_default="3"),
    )
    op.add_column(
        "document_jobs",
        sa.Column("progress_pct", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "document_jobs",
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index(
        "uq_document_jobs_idempotency",
        "document_jobs",
        ["project_id", "paper_id", "idempotency_key"],
        unique=True,
        postgresql_where=sa.text("idempotency_key <> ''"),
    )

    op.add_column(
        "extracted_findings",
        sa.Column(
            "job_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("document_jobs.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "extracted_findings",
        sa.Column(
            "category",
            sa.String(48),
            nullable=False,
            server_default=sa.text("'scientific_observations'"),
        ),
    )
    op.add_column("extracted_findings", sa.Column("page_num", sa.Integer(), nullable=True))
    op.add_column("extracted_findings", sa.Column("section_title", sa.String(200), nullable=True))
    op.add_column("extracted_findings", sa.Column("evidence_text", sa.Text(), nullable=True))
    op.add_column("extracted_findings", sa.Column("extracted_value", sa.Text(), nullable=True))
    op.add_column("extracted_findings", sa.Column("unit", sa.String(64), nullable=True))
    op.add_column("extracted_findings", sa.Column("uncertainty_note", sa.Text(), nullable=True))
    op.add_column("extracted_findings", sa.Column("verification_note", sa.Text(), nullable=True))
    op.add_column(
        "extracted_findings",
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_extracted_findings_job_id", "extracted_findings", ["job_id"])
    op.create_index("ix_extracted_findings_category", "extracted_findings", ["category"])


def downgrade() -> None:
    op.drop_index("ix_extracted_findings_category", table_name="extracted_findings")
    op.drop_index("ix_extracted_findings_job_id", table_name="extracted_findings")
    op.drop_column("extracted_findings", "verified_at")
    op.drop_column("extracted_findings", "verification_note")
    op.drop_column("extracted_findings", "uncertainty_note")
    op.drop_column("extracted_findings", "unit")
    op.drop_column("extracted_findings", "extracted_value")
    op.drop_column("extracted_findings", "evidence_text")
    op.drop_column("extracted_findings", "section_title")
    op.drop_column("extracted_findings", "page_num")
    op.drop_column("extracted_findings", "category")
    op.drop_column("extracted_findings", "job_id")

    op.drop_index("uq_document_jobs_idempotency", table_name="document_jobs")
    op.drop_column("document_jobs", "updated_at")
    op.drop_column("document_jobs", "progress_pct")
    op.drop_column("document_jobs", "max_attempts")
    op.drop_column("document_jobs", "idempotency_key")

    op.drop_column("papers", "ocr_status")
    op.drop_column("papers", "page_count")

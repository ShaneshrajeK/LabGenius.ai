"""Module 07 Semantic Retrieval & Evidence Engine schema extensions.

Revision ID: 0006_module_07_semantic_retrieval
Revises: 0005_module_06_pdf_extraction
Create Date: 2026-12-27
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006_module_07_semantic_retrieval"
down_revision: str | None = "0005_module_06_pdf_extraction"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "document_chunks",
        sa.Column("content_sha256", sa.String(64), nullable=True),
    )
    op.create_index(
        "ix_document_chunks_content_sha256",
        "document_chunks",
        ["content_sha256"],
    )
    op.create_index(
        "ix_document_chunks_paper_section_page",
        "document_chunks",
        ["paper_id", "section_title", "page_num"],
    )
    op.create_index(
        "ix_document_chunks_embedding_model",
        "document_chunks",
        ["embedding_model"],
    )
    op.create_index(
        "ix_evidence_references_finding_id",
        "evidence_references",
        ["finding_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_evidence_references_finding_id", table_name="evidence_references")
    op.drop_index("ix_document_chunks_embedding_model", table_name="document_chunks")
    op.drop_index("ix_document_chunks_paper_section_page", table_name="document_chunks")
    op.drop_index("ix_document_chunks_content_sha256", table_name="document_chunks")
    op.drop_column("document_chunks", "content_sha256")

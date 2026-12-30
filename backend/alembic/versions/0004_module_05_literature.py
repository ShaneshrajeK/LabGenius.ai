"""Module 05 Scientific Literature Discovery schema extensions.

Revision ID: 0004_module_05_literature
Revises: 0003_module_04_projects
Create Date: 2026-12-27
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0004_module_05_literature"
down_revision: str | None = "0003_module_04_projects"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("papers", sa.Column("abstract", sa.Text(), nullable=True))
    op.add_column("papers", sa.Column("venue", sa.String(300), nullable=True))
    op.add_column("papers", sa.Column("publication_date", sa.String(32), nullable=True))
    op.add_column(
        "papers",
        sa.Column(
            "source_provider",
            sa.String(64),
            nullable=False,
            server_default=sa.text("'manual'"),
        ),
    )
    op.add_column(
        "papers",
        sa.Column(
            "external_ids",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "papers",
        sa.Column(
            "is_open_access",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )
    op.add_column("papers", sa.Column("oa_status", sa.String(32), nullable=True))
    op.add_column("papers", sa.Column("oa_url", sa.Text(), nullable=True))
    op.add_column("papers", sa.Column("license_url", sa.Text(), nullable=True))

    op.create_index(
        "uq_papers_uploaded_by_doi",
        "papers",
        ["uploaded_by", "doi"],
        unique=True,
        postgresql_where=sa.text("doi IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_papers_uploaded_by_doi", table_name="papers")
    op.drop_column("papers", "license_url")
    op.drop_column("papers", "oa_url")
    op.drop_column("papers", "oa_status")
    op.drop_column("papers", "is_open_access")
    op.drop_column("papers", "external_ids")
    op.drop_column("papers", "source_provider")
    op.drop_column("papers", "publication_date")
    op.drop_column("papers", "venue")
    op.drop_column("papers", "abstract")

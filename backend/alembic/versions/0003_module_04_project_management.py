"""Module 04 Research Project Management schema extensions.

Revision ID: 0003_module_04_projects
Revises: 0002_module_03_database
Create Date: 2026-12-27
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0003_module_04_projects"
down_revision: str | None = "0002_module_03_database"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Extend approved research_projects table with configurable objectives, schemas, history, and archive timestamp.
    op.add_column("research_projects", sa.Column("research_objective", sa.Text(), nullable=True))
    op.add_column(
        "research_projects",
        sa.Column(
            "experiment_schema",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text(
                '\'{"independent_variables": [], "dependent_variables": [], "constraints": []}\'::jsonb'
            ),
        ),
    )
    op.add_column(
        "research_projects",
        sa.Column(
            "research_history",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "research_projects",
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_research_projects_status", "research_projects", ["status"])
    op.create_check_constraint(
        "ck_research_projects_status",
        "research_projects",
        "status IN ('active', 'archived')",
    )

    # Extend approved research_questions table with scientific rationale and optional target metric linkage.
    op.add_column("research_questions", sa.Column("rationale", sa.Text(), nullable=True))
    op.add_column("research_questions", sa.Column("target_metric", sa.String(120), nullable=True))
    op.create_check_constraint(
        "ck_research_questions_status",
        "research_questions",
        "status IN ('open', 'investigating', 'answered', 'deferred')",
    )
    op.create_check_constraint(
        "ck_research_questions_priority",
        "research_questions",
        "priority >= 1 AND priority <= 5",
    )


def downgrade() -> None:
    op.drop_constraint("ck_research_questions_priority", "research_questions", type_="check")
    op.drop_constraint("ck_research_questions_status", "research_questions", type_="check")
    op.drop_column("research_questions", "target_metric")
    op.drop_column("research_questions", "rationale")

    op.drop_constraint("ck_research_projects_status", "research_projects", type_="check")
    op.drop_index("ix_research_projects_status", table_name="research_projects")
    op.drop_column("research_projects", "archived_at")
    op.drop_column("research_projects", "research_history")
    op.drop_column("research_projects", "experiment_schema")
    op.drop_column("research_projects", "research_objective")

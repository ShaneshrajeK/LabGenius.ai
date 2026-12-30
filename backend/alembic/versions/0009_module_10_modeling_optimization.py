"""Module 10 Predictive Modelling & Bayesian Optimization additive schema extensions.

Revision ID: 0009_module_10_modeling_optimization
Revises: 0008_module_09_experimental_data
Create Date: 2026-12-27
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0009_module_10_modeling_optimization"
down_revision: str | None = "0008_module_09_experimental_data"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 1. Extend model_versions with leakage audits, split manifests, seed, provenance & OLS diagnostics
    op.add_column(
        "model_versions",
        sa.Column("random_seed", sa.Integer(), nullable=False, server_default="42"),
    )
    op.add_column(
        "model_versions",
        sa.Column("target_variable", sa.String(80), nullable=True),
    )
    op.add_column(
        "model_versions",
        sa.Column(
            "provenance_category",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'user_entered'"),
        ),
    )
    op.add_column(
        "model_versions",
        sa.Column("split_strategy", sa.String(48), nullable=True),
    )
    op.add_column(
        "model_versions",
        sa.Column(
            "split_manifest",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "model_versions",
        sa.Column(
            "leakage_checks",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "model_versions",
        sa.Column(
            "diagnostics",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.create_index("ix_model_versions_target_variable", "model_versions", ["target_variable"])

    # 2. Extend optimization_runs with objective config, exploration xi, provenance & notes
    op.add_column(
        "optimization_runs",
        sa.Column("target_variable", sa.String(80), nullable=True),
    )
    op.add_column(
        "optimization_runs",
        sa.Column(
            "objective_mode",
            sa.String(16),
            nullable=False,
            server_default=sa.text("'maximize'"),
        ),
    )
    op.add_column(
        "optimization_runs",
        sa.Column(
            "xi",
            sa.Numeric(8, 4),
            nullable=False,
            server_default="0.0100",
        ),
    )
    op.add_column(
        "optimization_runs",
        sa.Column(
            "provenance_category",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'user_entered'"),
        ),
    )
    op.add_column("optimization_runs", sa.Column("notes", sa.Text(), nullable=True))

    # 3. Extend recommendations with dataset provenance, constraint validation, explanation & observed tracking
    op.add_column(
        "recommendations",
        sa.Column(
            "dataset_version_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("dataset_versions.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column("recommendations", sa.Column("explanation", sa.Text(), nullable=True))
    op.add_column(
        "recommendations",
        sa.Column(
            "constraint_validation_status",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'passed'"),
        ),
    )
    op.add_column(
        "recommendations",
        sa.Column(
            "constraint_checks",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "recommendations",
        sa.Column(
            "predicted_ci95",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "recommendations",
        sa.Column("actual_observed_value", sa.Numeric(10, 4), nullable=True),
    )
    op.add_column(
        "recommendations",
        sa.Column(
            "source_strategy",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'bayesian_ei'"),
        ),
    )
    op.create_index("ix_recommendations_dataset_version_id", "recommendations", ["dataset_version_id"])


def downgrade() -> None:
    op.drop_index("ix_recommendations_dataset_version_id", table_name="recommendations")
    for col in (
        "source_strategy",
        "actual_observed_value",
        "predicted_ci95",
        "constraint_checks",
        "constraint_validation_status",
        "explanation",
        "dataset_version_id",
    ):
        op.drop_column("recommendations", col)

    for col in (
        "notes",
        "provenance_category",
        "xi",
        "objective_mode",
        "target_variable",
    ):
        op.drop_column("optimization_runs", col)

    op.drop_index("ix_model_versions_target_variable", table_name="model_versions")
    for col in (
        "diagnostics",
        "leakage_checks",
        "split_manifest",
        "split_strategy",
        "provenance_category",
        "target_variable",
        "random_seed",
    ):
        op.drop_column("model_versions", col)

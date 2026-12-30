"""Module 09 Experimental Data Management additive schema extensions.

Revision ID: 0008_module_09_experimental_data
Revises: 0007_module_08_chem_hypotheses
Create Date: 2026-12-27
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0008_module_09_experimental_data"
down_revision: str | None = "0007_module_08_chem_hypotheses"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    evidence_type_enum = postgresql.ENUM(
        "observed",
        "simulated",
        "predicted",
        "ai_interpreted",
        name="evidence_type_enum",
        create_type=False,
    )

    # 1. Extend datasets for original file preservation & strict 5-way provenance separation
    op.add_column("datasets", sa.Column("original_filename", sa.String(255), nullable=True))
    op.add_column("datasets", sa.Column("original_storage_path", sa.Text(), nullable=True))
    op.add_column("datasets", sa.Column("original_sha256", sa.String(64), nullable=True))
    op.add_column(
        "datasets",
        sa.Column(
            "provenance_category",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'user_entered'"),
        ),
    )
    op.add_column(
        "datasets",
        sa.Column(
            "default_column_mapping",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "datasets",
        sa.Column("is_archived", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column(
        "datasets",
        sa.Column(
            "metadata_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.create_index("ix_datasets_provenance_category", "datasets", ["provenance_category"])

    # 2. Extend dataset_versions for immutable original vs reproducible processed snapshots
    op.add_column(
        "dataset_versions",
        sa.Column("version_number", sa.Integer(), nullable=False, server_default="1"),
    )
    op.add_column(
        "dataset_versions",
        sa.Column(
            "version_kind",
            sa.String(24),
            nullable=False,
            server_default=sa.text("'original'"),
        ),
    )
    op.add_column(
        "dataset_versions",
        sa.Column(
            "parent_version_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("dataset_versions.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "dataset_versions",
        sa.Column("is_immutable", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )
    op.add_column("dataset_versions", sa.Column("storage_path", sa.Text(), nullable=True))
    op.add_column(
        "dataset_versions",
        sa.Column(
            "column_mapping",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "dataset_versions",
        sa.Column(
            "validation_report",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "dataset_versions",
        sa.Column(
            "processing_config",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "dataset_versions",
        sa.Column("processing_config_sha256", sa.String(64), nullable=True),
    )
    op.add_column(
        "dataset_versions",
        sa.Column(
            "transformation_history",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "dataset_versions",
        sa.Column(
            "provenance_summary",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "dataset_versions",
        sa.Column(
            "rows_data",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.create_index("ix_dataset_versions_parent_version_id", "dataset_versions", ["parent_version_id"])

    # 3. Extend experiments for dataset linkage, 5-way provenance separation, and schema snapshots
    op.add_column(
        "experiments",
        sa.Column(
            "dataset_version_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("dataset_versions.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "experiments",
        sa.Column(
            "provenance_category",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'user_entered'"),
        ),
    )
    op.add_column(
        "experiments",
        sa.Column(
            "evidence_type",
            evidence_type_enum,
            nullable=False,
            server_default=sa.text("'observed'"),
        ),
    )
    op.add_column(
        "experiments",
        sa.Column(
            "schema_snapshot",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column("experiments", sa.Column("notes", sa.Text(), nullable=True))
    op.add_column(
        "experiments",
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ix_experiments_dataset_version_id", "experiments", ["dataset_version_id"])
    op.create_index("ix_experiments_provenance_category", "experiments", ["provenance_category"])

    # 4. Extend experiment_results for provenance separation, unit normalization, and validation flags
    op.add_column(
        "experiment_results",
        sa.Column(
            "dataset_version_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("dataset_versions.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "experiment_results",
        sa.Column(
            "provenance_category",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'user_entered'"),
        ),
    )
    op.add_column(
        "experiment_results",
        sa.Column(
            "normalized_measurements",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "experiment_results",
        sa.Column(
            "unit_normalizations",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "experiment_results",
        sa.Column(
            "validation_issues",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "experiment_results",
        sa.Column(
            "missing_fields",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "experiment_results",
        sa.Column("is_outlier", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column(
        "experiment_results",
        sa.Column(
            "outlier_reasons",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column("experiment_results", sa.Column("source_reference", sa.Text(), nullable=True))
    op.create_index(
        "ix_experiment_results_dataset_version_id",
        "experiment_results",
        ["dataset_version_id"],
    )
    op.create_index(
        "ix_experiment_results_provenance_category",
        "experiment_results",
        ["provenance_category"],
    )


def downgrade() -> None:
    op.drop_index("ix_experiment_results_provenance_category", table_name="experiment_results")
    op.drop_index("ix_experiment_results_dataset_version_id", table_name="experiment_results")
    for col in (
        "source_reference",
        "outlier_reasons",
        "is_outlier",
        "missing_fields",
        "validation_issues",
        "unit_normalizations",
        "normalized_measurements",
        "provenance_category",
        "dataset_version_id",
    ):
        op.drop_column("experiment_results", col)

    op.drop_index("ix_experiments_provenance_category", table_name="experiments")
    op.drop_index("ix_experiments_dataset_version_id", table_name="experiments")
    for col in (
        "updated_at",
        "notes",
        "schema_snapshot",
        "evidence_type",
        "provenance_category",
        "dataset_version_id",
    ):
        op.drop_column("experiments", col)

    op.drop_index("ix_dataset_versions_parent_version_id", table_name="dataset_versions")
    for col in (
        "rows_data",
        "provenance_summary",
        "transformation_history",
        "processing_config_sha256",
        "processing_config",
        "validation_report",
        "column_mapping",
        "storage_path",
        "is_immutable",
        "parent_version_id",
        "version_kind",
        "version_number",
    ):
        op.drop_column("dataset_versions", col)

    op.drop_index("ix_datasets_provenance_category", table_name="datasets")
    for col in (
        "metadata_json",
        "is_archived",
        "default_column_mapping",
        "provenance_category",
        "original_sha256",
        "original_storage_path",
        "original_filename",
    ):
        op.drop_column("datasets", col)

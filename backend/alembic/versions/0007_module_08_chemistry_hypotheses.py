"""Module 08 Chemical Intelligence & Hypothesis Generation additive schema extensions.

Revision ID: 0007_module_08_chem_hypotheses
Revises: 0006_module_07_semantic_retrieval
Create Date: 2026-12-27
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0007_module_08_chem_hypotheses"
down_revision: str | None = "0006_module_07_semantic_retrieval"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 1. Extend chemicals with RDKit canonical identity & computed descriptors
    op.add_column("chemicals", sa.Column("inchi", sa.Text(), nullable=True))
    op.add_column("chemicals", sa.Column("exact_mass", sa.Numeric(12, 6), nullable=True))
    op.add_column("chemicals", sa.Column("logp", sa.Numeric(8, 4), nullable=True))
    op.add_column("chemicals", sa.Column("tpsa", sa.Numeric(8, 4), nullable=True))
    op.add_column("chemicals", sa.Column("hbd", sa.Integer(), nullable=True))
    op.add_column("chemicals", sa.Column("hba", sa.Integer(), nullable=True))
    op.add_column("chemicals", sa.Column("rotatable_bonds", sa.Integer(), nullable=True))
    op.add_column("chemicals", sa.Column("heavy_atom_count", sa.Integer(), nullable=True))
    op.add_column("chemicals", sa.Column("formal_charge", sa.Integer(), nullable=True))
    op.add_column(
        "chemicals",
        sa.Column(
            "descriptor_meta",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )

    op.execute(
        "CREATE POLICY chemicals_auth_update ON chemicals FOR UPDATE "
        "USING (public.current_actor_uid() IS NOT NULL) "
        "WITH CHECK (public.current_actor_uid() IS NOT NULL);"
    )

    # 2. Extend reaction_components with explicit reactant/agent/product side & index
    op.add_column(
        "reaction_components",
        sa.Column(
            "component_side",
            sa.String(24),
            nullable=False,
            server_default=sa.text("'reactant'"),
        ),
    )
    op.add_column(
        "reaction_components",
        sa.Column("component_index", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column("reaction_components", sa.Column("role_notes", sa.Text(), nullable=True))

    # 3. Extend hypotheses & hypothesis_versions for epistemic separation and immutable approvals
    op.add_column(
        "hypotheses",
        sa.Column("current_version_number", sa.Integer(), nullable=False, server_default="1"),
    )
    op.add_column(
        "hypotheses",
        sa.Column("approved_version_id", postgresql.UUID(as_uuid=True), nullable=True),
    )

    op.add_column(
        "hypothesis_versions",
        sa.Column(
            "independent_variables",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "hypothesis_versions",
        sa.Column(
            "dependent_variables",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "hypothesis_versions",
        sa.Column(
            "supporting_evidence",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "hypothesis_versions",
        sa.Column(
            "contradictory_evidence",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "hypothesis_versions",
        sa.Column(
            "direct_evidence_items",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "hypothesis_versions",
        sa.Column(
            "ai_interpretations",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "hypothesis_versions",
        sa.Column(
            "assumptions",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "hypothesis_versions",
        sa.Column(
            "unverified_claims",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "hypothesis_versions",
        sa.Column("proposed_validation_method", sa.Text(), nullable=True),
    )
    op.add_column("hypothesis_versions", sa.Column("limitations", sa.Text(), nullable=True))
    op.add_column(
        "hypothesis_versions",
        sa.Column(
            "generation_context",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "hypothesis_versions",
        sa.Column(
            "approval_status",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'pending_review'"),
        ),
    )
    op.add_column(
        "hypothesis_versions",
        sa.Column(
            "reviewed_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "hypothesis_versions",
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column("hypothesis_versions", sa.Column("review_note", sa.Text(), nullable=True))
    op.add_column(
        "hypothesis_versions",
        sa.Column("is_immutable", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )

    # 4. Link evidence_references optionally to specific immutable hypothesis versions
    op.add_column(
        "evidence_references",
        sa.Column(
            "hypothesis_version_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("hypothesis_versions.id", ondelete="CASCADE"),
            nullable=True,
        ),
    )
    op.create_index(
        "ix_evidence_references_hypothesis_version_id",
        "evidence_references",
        ["hypothesis_version_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_evidence_references_hypothesis_version_id", table_name="evidence_references"
    )
    op.drop_column("evidence_references", "hypothesis_version_id")

    for col in (
        "is_immutable",
        "review_note",
        "reviewed_at",
        "reviewed_by",
        "approval_status",
        "generation_context",
        "limitations",
        "proposed_validation_method",
        "unverified_claims",
        "assumptions",
        "ai_interpretations",
        "direct_evidence_items",
        "contradictory_evidence",
        "supporting_evidence",
        "dependent_variables",
        "independent_variables",
    ):
        op.drop_column("hypothesis_versions", col)

    op.drop_column("hypotheses", "approved_version_id")
    op.drop_column("hypotheses", "current_version_number")

    for col in ("role_notes", "component_index", "component_side"):
        op.drop_column("reaction_components", col)

    op.execute("DROP POLICY IF EXISTS chemicals_auth_update ON chemicals;")
    for col in (
        "descriptor_meta",
        "formal_charge",
        "heavy_atom_count",
        "rotatable_bonds",
        "hba",
        "hbd",
        "tpsa",
        "logp",
        "exact_mass",
        "inchi",
    ):
        op.drop_column("chemicals", col)

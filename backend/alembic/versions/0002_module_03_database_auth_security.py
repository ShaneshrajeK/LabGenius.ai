"""Module 03 Database, Auth & Security: 23 approved entities, pgvector HNSW, and RLS policies.

Revision ID: 0002_module_03_database
Revises: 0001_module_02_foundation
Create Date: 2026-12-27
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from pgvector.sqlalchemy import Vector
from sqlalchemy.dialects import postgresql

revision: str = "0002_module_03_database"
down_revision: str | None = "0001_module_02_foundation"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS pgcrypto;")
    op.execute("CREATE EXTENSION IF NOT EXISTS vector;")

    user_role_enum = postgresql.ENUM(
        "admin", "researcher", "reviewer", "viewer", name="user_role_enum", create_type=False
    )
    project_visibility_enum = postgresql.ENUM(
        "private", "shared", "public", name="project_visibility_enum", create_type=False
    )
    evidence_type_enum = postgresql.ENUM(
        "observed",
        "simulated",
        "predicted",
        "ai_interpreted",
        name="evidence_type_enum",
        create_type=False,
    )
    data_classification_enum = postgresql.ENUM(
        "public", "internal", "confidential", name="data_classification_enum", create_type=False
    )
    job_status_enum = postgresql.ENUM(
        "queued",
        "running",
        "awaiting_approval",
        "retry_wait",
        "succeeded",
        "failed",
        "cancelled",
        name="job_status_enum",
        create_type=False,
    )

    bind = op.get_bind()
    user_role_enum.create(bind, checkfirst=True)
    project_visibility_enum.create(bind, checkfirst=True)
    evidence_type_enum.create(bind, checkfirst=True)

    # 1. users
    op.create_table(
        "users",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("email", sa.String(255), nullable=False, unique=True),
        sa.Column("full_name", sa.String(120), nullable=True),
        sa.Column("role", user_role_enum, nullable=False, server_default=sa.text("'researcher'")),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_users_email", "users", ["email"], unique=True)

    # 2. research_projects
    op.create_table(
        "research_projects",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("owner_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("workspace_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("workspaces.id", ondelete="SET NULL"), nullable=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("slug", sa.String(100), nullable=False, unique=True),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("domain", sa.String(80), nullable=False, server_default=sa.text("'chemistry'")),
        sa.Column("visibility", project_visibility_enum, nullable=False, server_default=sa.text("'private'")),
        sa.Column("data_classification", data_classification_enum, nullable=False, server_default=sa.text("'internal'")),
        sa.Column("status", sa.String(32), nullable=False, server_default=sa.text("'active'")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_research_projects_owner_id", "research_projects", ["owner_id"])
    op.create_index("ix_research_projects_workspace_id", "research_projects", ["workspace_id"])
    op.create_index("ix_research_projects_slug", "research_projects", ["slug"], unique=True)

    # 3. research_questions
    op.create_table(
        "research_questions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("research_projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("question_text", sa.Text(), nullable=False),
        sa.Column("objective", sa.Text(), nullable=True),
        sa.Column("status", sa.String(32), nullable=False, server_default=sa.text("'open'")),
        sa.Column("priority", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_research_questions_project_id", "research_questions", ["project_id"])

    # 4. papers
    op.create_table(
        "papers",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("uploaded_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("title", sa.String(500), nullable=False),
        sa.Column("authors", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("doi", sa.String(128), nullable=True),
        sa.Column("source_url", sa.Text(), nullable=True),
        sa.Column("storage_path", sa.Text(), nullable=True),
        sa.Column("mime_type", sa.String(120), nullable=False, server_default=sa.text("'application/pdf'")),
        sa.Column("file_size_bytes", sa.Integer(), nullable=True),
        sa.Column("sha256", sa.String(64), nullable=False, unique=True),
        sa.Column("license_note", sa.String(200), nullable=True),
        sa.Column("publication_year", sa.Integer(), nullable=True),
        sa.Column("ingest_status", sa.String(32), nullable=False, server_default=sa.text("'pending'")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_papers_uploaded_by", "papers", ["uploaded_by"])
    op.create_index("ix_papers_doi", "papers", ["doi"])

    # 5. project_papers
    op.create_table(
        "project_papers",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("research_projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("paper_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("papers.id", ondelete="CASCADE"), nullable=False),
        sa.Column("added_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("relevance_note", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.UniqueConstraint("project_id", "paper_id", name="uq_project_papers_pair"),
    )
    op.create_index("ix_project_papers_project_id", "project_papers", ["project_id"])
    op.create_index("ix_project_papers_paper_id", "project_papers", ["paper_id"])

    # 6. document_jobs
    op.create_table(
        "document_jobs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("research_projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("paper_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("papers.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("job_type", sa.String(64), nullable=False),
        sa.Column("status", job_status_enum, nullable=False, server_default=sa.text("'queued'")),
        sa.Column("parser_engine", sa.String(40), nullable=True),
        sa.Column("attempt", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("checkpoint", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("error_detail", postgresql.JSONB(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_document_jobs_project_id", "document_jobs", ["project_id"])
    op.create_index("ix_document_jobs_paper_id", "document_jobs", ["paper_id"])

    # 7. document_chunks (with pgvector 384-dim embedding + HNSW + GIN FTS)
    op.create_table(
        "document_chunks",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("paper_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("papers.id", ondelete="CASCADE"), nullable=False),
        sa.Column("page_num", sa.Integer(), nullable=False),
        sa.Column("chunk_index", sa.Integer(), nullable=False),
        sa.Column("section_title", sa.String(200), nullable=True),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("token_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("bbox_json", postgresql.JSONB(), nullable=True),
        sa.Column("embedding", Vector(384), nullable=True),
        sa.Column("embedding_model", sa.String(100), nullable=False, server_default=sa.text("'BAAI/bge-small-en-v1.5'")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.UniqueConstraint("paper_id", "chunk_index", name="uq_document_chunks_paper_index"),
    )
    op.create_index("ix_document_chunks_paper_id", "document_chunks", ["paper_id"])
    op.create_index(
        "ix_document_chunks_embedding_hnsw",
        "document_chunks",
        ["embedding"],
        postgresql_using="hnsw",
        postgresql_with={"m": 16, "ef_construction": 64},
        postgresql_ops={"embedding": "vector_cosine_ops"},
    )
    op.create_index(
        "ix_document_chunks_content_fts",
        "document_chunks",
        [sa.text("to_tsvector('english', content)")],
        postgresql_using="gin",
    )

    # 8. extracted_findings
    op.create_table(
        "extracted_findings",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("research_projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("paper_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("papers.id", ondelete="CASCADE"), nullable=False),
        sa.Column("chunk_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("document_chunks.id", ondelete="SET NULL"), nullable=True),
        sa.Column("finding_text", sa.Text(), nullable=False),
        sa.Column("structured_data", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("evidence_type", evidence_type_enum, nullable=False, server_default=sa.text("'ai_interpreted'")),
        sa.Column("confidence", sa.Numeric(4, 3), nullable=True),
        sa.Column("verification_status", sa.String(32), nullable=False, server_default=sa.text("'pending'")),
        sa.Column("verified_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_extracted_findings_project_id", "extracted_findings", ["project_id"])
    op.create_index("ix_extracted_findings_paper_id", "extracted_findings", ["paper_id"])
    op.create_index("ix_extracted_findings_chunk_id", "extracted_findings", ["chunk_id"])

    # 9. chemicals
    op.create_table(
        "chemicals",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("smiles", sa.Text(), nullable=False),
        sa.Column("canonical_smiles", sa.Text(), nullable=False),
        sa.Column("inchikey", sa.String(27), nullable=True, unique=True),
        sa.Column("molecular_formula", sa.String(80), nullable=True),
        sa.Column("molecular_weight", sa.Numeric(10, 4), nullable=True),
        sa.Column("hazard_flags", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_chemicals_canonical_smiles", "chemicals", ["canonical_smiles"])
    op.create_index("ix_chemicals_inchikey", "chemicals", ["inchikey"], unique=True)

    # 10. datasets
    op.create_table(
        "datasets",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("research_projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("source_name", sa.String(80), nullable=False, server_default=sa.text("'ord'")),
        sa.Column("ord_dataset_id", sa.String(120), nullable=True),
        sa.Column("reaction_family", sa.String(120), nullable=True),
        sa.Column("license", sa.String(80), nullable=False, server_default=sa.text("'CC-BY-SA-4.0'")),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.UniqueConstraint("project_id", "name", name="uq_datasets_project_name"),
    )
    op.create_index("ix_datasets_project_id", "datasets", ["project_id"])
    op.create_index("ix_datasets_ord_dataset_id", "datasets", ["ord_dataset_id"])
    op.create_index("ix_datasets_reaction_family", "datasets", ["reaction_family"])

    # 11. dataset_versions
    op.create_table(
        "dataset_versions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("dataset_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("datasets.id", ondelete="CASCADE"), nullable=False),
        sa.Column("version_tag", sa.String(64), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("row_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("schema_checksum", sa.String(64), nullable=True),
        sa.Column("split_manifest", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("metadata_json", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.UniqueConstraint("dataset_id", "version_tag", name="uq_dataset_versions_tag"),
    )
    op.create_index("ix_dataset_versions_dataset_id", "dataset_versions", ["dataset_id"])

    # 12. reactions
    op.create_table(
        "reactions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("research_projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("dataset_version_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("dataset_versions.id", ondelete="SET NULL"), nullable=True),
        sa.Column("ord_reaction_id", sa.String(160), nullable=True),
        sa.Column("reaction_smiles", sa.Text(), nullable=False),
        sa.Column("canonical_smiles", sa.Text(), nullable=True),
        sa.Column("reaction_family", sa.String(120), nullable=True),
        sa.Column("temperature_c", sa.Numeric(8, 3), nullable=True),
        sa.Column("temperature_specified", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("duration_s", sa.Numeric(12, 3), nullable=True),
        sa.Column("duration_specified", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("yield_pct", sa.Numeric(6, 3), nullable=True),
        sa.Column("yield_status", sa.String(24), nullable=False, server_default=sa.text("'not_reported'")),
        sa.Column("evidence_type", evidence_type_enum, nullable=False, server_default=sa.text("'observed'")),
        sa.Column("provenance_meta", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_reactions_project_id", "reactions", ["project_id"])
    op.create_index("ix_reactions_dataset_version_id", "reactions", ["dataset_version_id"])
    op.create_index("ix_reactions_ord_reaction_id", "reactions", ["ord_reaction_id"])
    op.create_index("ix_reactions_canonical_smiles", "reactions", ["canonical_smiles"])
    op.create_index("ix_reactions_reaction_family", "reactions", ["reaction_family"])

    # 13. reaction_components
    op.create_table(
        "reaction_components",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("reaction_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("reactions.id", ondelete="CASCADE"), nullable=False),
        sa.Column("chemical_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("chemicals.id", ondelete="SET NULL"), nullable=True),
        sa.Column("role", sa.String(32), nullable=False),
        sa.Column("smiles", sa.Text(), nullable=True),
        sa.Column("amount_value", sa.Numeric(14, 6), nullable=True),
        sa.Column("amount_unit", sa.String(32), nullable=True),
        sa.Column("is_specified", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_reaction_components_reaction_id", "reaction_components", ["reaction_id"])
    op.create_index("ix_reaction_components_chemical_id", "reaction_components", ["chemical_id"])

    # 14. hypotheses
    op.create_table(
        "hypotheses",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("research_projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("question_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("research_questions.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("title", sa.String(240), nullable=False),
        sa.Column("status", sa.String(32), nullable=False, server_default=sa.text("'draft'")),
        sa.Column("evidence_type", evidence_type_enum, nullable=False, server_default=sa.text("'ai_interpreted'")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_hypotheses_project_id", "hypotheses", ["project_id"])
    op.create_index("ix_hypotheses_question_id", "hypotheses", ["question_id"])

    # 15. hypothesis_versions
    op.create_table(
        "hypothesis_versions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("hypothesis_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("hypotheses.id", ondelete="CASCADE"), nullable=False),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("statement", sa.Text(), nullable=False),
        sa.Column("falsification_criteria", sa.Text(), nullable=False),
        sa.Column("rationale", sa.Text(), nullable=True),
        sa.Column("evidence_type", evidence_type_enum, nullable=False, server_default=sa.text("'ai_interpreted'")),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.UniqueConstraint("hypothesis_id", "version_number", name="uq_hypothesis_version"),
    )
    op.create_index("ix_hypothesis_versions_hypothesis_id", "hypothesis_versions", ["hypothesis_id"])

    # 16. experiments
    op.create_table(
        "experiments",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("research_projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("hypothesis_version_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("hypothesis_versions.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("protocol_spec", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("status", sa.String(32), nullable=False, server_default=sa.text("'planned'")),
        sa.Column("approved_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_experiments_project_id", "experiments", ["project_id"])

    # 17. experiment_results
    op.create_table(
        "experiment_results",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("experiment_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("experiments.id", ondelete="CASCADE"), nullable=False),
        sa.Column("reaction_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("reactions.id", ondelete="SET NULL"), nullable=True),
        sa.Column("recorded_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("observed_yield_pct", sa.Numeric(6, 3), nullable=True),
        sa.Column("assay_type", sa.String(64), nullable=True),
        sa.Column("measurements", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("evidence_type", evidence_type_enum, nullable=False, server_default=sa.text("'observed'")),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_experiment_results_experiment_id", "experiment_results", ["experiment_id"])

    # 18. evidence_references
    op.create_table(
        "evidence_references",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("research_projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("hypothesis_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("hypotheses.id", ondelete="CASCADE"), nullable=True),
        sa.Column("finding_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("extracted_findings.id", ondelete="CASCADE"), nullable=True),
        sa.Column("reaction_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("reactions.id", ondelete="CASCADE"), nullable=True),
        sa.Column("experiment_result_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("experiment_results.id", ondelete="CASCADE"), nullable=True),
        sa.Column("target_type", sa.String(32), nullable=False),
        sa.Column("support_stance", sa.String(24), nullable=False),
        sa.Column("rationale", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.CheckConstraint(
            "(CASE WHEN finding_id IS NOT NULL THEN 1 ELSE 0 END "
            "+ CASE WHEN reaction_id IS NOT NULL THEN 1 ELSE 0 END "
            "+ CASE WHEN experiment_result_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
            name="ck_evidence_references_single_target",
        ),
    )
    op.create_index("ix_evidence_references_project_id", "evidence_references", ["project_id"])
    op.create_index("ix_evidence_references_hypothesis_id", "evidence_references", ["hypothesis_id"])

    # 19. model_versions
    op.create_table(
        "model_versions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("research_projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("dataset_version_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("dataset_versions.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("algorithm", sa.String(80), nullable=False),
        sa.Column("hyperparams", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("feature_schema", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("metrics", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("artifact_path", sa.Text(), nullable=True),
        sa.Column("artifact_sha256", sa.String(64), nullable=True),
        sa.Column("env_manifest", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("evidence_type", evidence_type_enum, nullable=False, server_default=sa.text("'predicted'")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_model_versions_project_id", "model_versions", ["project_id"])
    op.create_index("ix_model_versions_dataset_version_id", "model_versions", ["dataset_version_id"])

    # 20. optimization_runs
    op.create_table(
        "optimization_runs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("research_projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("dataset_version_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("dataset_versions.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("model_version_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("model_versions.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("acquisition_fn", sa.String(24), nullable=False),
        sa.Column("design_space", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("budget_iters", sa.Integer(), nullable=False),
        sa.Column("seed", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False, server_default=sa.text("'queued'")),
        sa.Column("benchmark_results", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_optimization_runs_project_id", "optimization_runs", ["project_id"])

    # 21. recommendations
    op.create_table(
        "recommendations",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("optimization_run_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("optimization_runs.id", ondelete="CASCADE"), nullable=False),
        sa.Column("iteration", sa.Integer(), nullable=False),
        sa.Column("candidate_params", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("predicted_mean", sa.Numeric(8, 4), nullable=True),
        sa.Column("predicted_std", sa.Numeric(8, 4), nullable=True),
        sa.Column("acquisition_score", sa.Numeric(12, 6), nullable=True),
        sa.Column("hazard_flags", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("evidence_type", evidence_type_enum, nullable=False, server_default=sa.text("'predicted'")),
        sa.Column("approval_status", sa.String(32), nullable=False, server_default=sa.text("'pending'")),
        sa.Column("reviewed_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("observed_experiment_result_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("experiment_results.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_recommendations_optimization_run_id", "recommendations", ["optimization_run_id"])

    # 22. research_reports
    op.create_table(
        "research_reports",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("research_projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("title", sa.String(240), nullable=False),
        sa.Column("report_markdown", sa.Text(), nullable=False),
        sa.Column("provenance_manifest", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("evidence_summary", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_research_reports_project_id", "research_reports", ["project_id"])

    # 23. background_jobs
    op.create_table(
        "background_jobs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("research_projects.id", ondelete="CASCADE"), nullable=True),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("job_type", sa.String(80), nullable=False),
        sa.Column("idempotency_key", sa.String(128), nullable=False),
        sa.Column("status", job_status_enum, nullable=False, server_default=sa.text("'queued'")),
        sa.Column("priority", sa.Integer(), nullable=False, server_default="100"),
        sa.Column("attempt", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("max_attempts", sa.Integer(), nullable=False, server_default="3"),
        sa.Column("lease_owner", sa.String(120), nullable=True),
        sa.Column("lease_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("next_run_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("checkpoint", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("result_refs", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("error_detail", postgresql.JSONB(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.UniqueConstraint("project_id", "idempotency_key", name="uq_bg_jobs_project_idempotency"),
    )
    op.create_index("ix_background_jobs_project_id", "background_jobs", ["project_id"])
    op.create_index(
        "ix_background_jobs_claimable",
        "background_jobs",
        ["status", "next_run_at", "priority"],
        postgresql_where=sa.text("status IN ('queued', 'retry_wait')"),
    )

    # RLS Helper Functions (SECURITY DEFINER with fixed search_path to avoid recursive policy evaluation)
    op.execute(
        """
        CREATE OR REPLACE FUNCTION public.is_project_owner(target_project_id uuid)
        RETURNS boolean
        LANGUAGE sql
        SECURITY DEFINER
        STABLE
        SET search_path = public
        AS $$
            SELECT EXISTS (
                SELECT 1 FROM public.research_projects p
                WHERE p.id = target_project_id
                  AND p.owner_id = public.current_actor_uid()
            );
        $$;
        """
    )
    op.execute(
        """
        CREATE OR REPLACE FUNCTION public.can_access_project(target_project_id uuid)
        RETURNS boolean
        LANGUAGE sql
        SECURITY DEFINER
        STABLE
        SET search_path = public
        AS $$
            SELECT EXISTS (
                SELECT 1 FROM public.research_projects p
                WHERE p.id = target_project_id
                  AND (
                      p.owner_id = public.current_actor_uid()
                      OR p.visibility = 'public'
                      OR (
                          p.workspace_id IS NOT NULL
                          AND EXISTS (
                              SELECT 1 FROM public.workspace_members m
                              WHERE m.workspace_id = p.workspace_id
                                AND m.user_id = public.current_actor_uid()
                          )
                      )
                  )
            );
        $$;
        """
    )
    op.execute(
        """
        CREATE OR REPLACE FUNCTION public.can_write_project(target_project_id uuid)
        RETURNS boolean
        LANGUAGE sql
        SECURITY DEFINER
        STABLE
        SET search_path = public
        AS $$
            SELECT EXISTS (
                SELECT 1 FROM public.research_projects p
                WHERE p.id = target_project_id
                  AND (
                      p.owner_id = public.current_actor_uid()
                      OR (
                          p.workspace_id IS NOT NULL
                          AND EXISTS (
                              SELECT 1 FROM public.workspace_members m
                              WHERE m.workspace_id = p.workspace_id
                                AND m.user_id = public.current_actor_uid()
                                AND m.role IN ('owner', 'researcher')
                          )
                      )
                  )
            );
        $$;
        """
    )

    all_tables = (
        "users",
        "research_projects",
        "research_questions",
        "papers",
        "project_papers",
        "document_jobs",
        "document_chunks",
        "extracted_findings",
        "evidence_references",
        "chemicals",
        "datasets",
        "dataset_versions",
        "reactions",
        "reaction_components",
        "hypotheses",
        "hypothesis_versions",
        "experiments",
        "experiment_results",
        "model_versions",
        "optimization_runs",
        "recommendations",
        "research_reports",
        "background_jobs",
    )
    for tbl in all_tables:
        op.execute(f"ALTER TABLE {tbl} ENABLE ROW LEVEL SECURITY;")

    # users RLS
    op.execute("CREATE POLICY users_self_select ON users FOR SELECT USING (id = public.current_actor_uid());")
    op.execute("CREATE POLICY users_self_insert ON users FOR INSERT WITH CHECK (id = public.current_actor_uid());")
    op.execute("CREATE POLICY users_self_update ON users FOR UPDATE USING (id = public.current_actor_uid()) WITH CHECK (id = public.current_actor_uid());")

    # research_projects RLS
    op.execute("CREATE POLICY research_projects_select ON research_projects FOR SELECT USING (public.can_access_project(id));")
    op.execute("CREATE POLICY research_projects_insert ON research_projects FOR INSERT WITH CHECK (owner_id = public.current_actor_uid());")
    op.execute("CREATE POLICY research_projects_update ON research_projects FOR UPDATE USING (public.is_project_owner(id)) WITH CHECK (public.is_project_owner(id));")
    op.execute("CREATE POLICY research_projects_delete ON research_projects FOR DELETE USING (public.is_project_owner(id));")

    # Direct project_id tables
    for tbl in (
        "research_questions",
        "project_papers",
        "document_jobs",
        "extracted_findings",
        "evidence_references",
        "datasets",
        "reactions",
        "hypotheses",
        "experiments",
        "model_versions",
        "optimization_runs",
        "research_reports",
    ):
        op.execute(f"CREATE POLICY {tbl}_select ON {tbl} FOR SELECT USING (public.can_access_project(project_id));")
        op.execute(f"CREATE POLICY {tbl}_insert ON {tbl} FOR INSERT WITH CHECK (public.can_write_project(project_id));")
        op.execute(f"CREATE POLICY {tbl}_update ON {tbl} FOR UPDATE USING (public.can_write_project(project_id)) WITH CHECK (public.can_write_project(project_id));")
        op.execute(f"CREATE POLICY {tbl}_delete ON {tbl} FOR DELETE USING (public.is_project_owner(project_id));")

    # papers & document_chunks RLS
    op.execute(
        """
        CREATE POLICY papers_select ON papers FOR SELECT USING (
            uploaded_by = public.current_actor_uid()
            OR EXISTS (
                SELECT 1 FROM public.project_papers pp
                WHERE pp.paper_id = papers.id AND public.can_access_project(pp.project_id)
            )
        );
        """
    )
    op.execute("CREATE POLICY papers_insert ON papers FOR INSERT WITH CHECK (uploaded_by = public.current_actor_uid());")
    op.execute("CREATE POLICY papers_update ON papers FOR UPDATE USING (uploaded_by = public.current_actor_uid()) WITH CHECK (uploaded_by = public.current_actor_uid());")
    op.execute("CREATE POLICY papers_delete ON papers FOR DELETE USING (uploaded_by = public.current_actor_uid());")

    op.execute(
        """
        CREATE POLICY document_chunks_select ON document_chunks FOR SELECT USING (
            EXISTS (
                SELECT 1 FROM public.papers p
                WHERE p.id = document_chunks.paper_id
                  AND (
                      p.uploaded_by = public.current_actor_uid()
                      OR EXISTS (
                          SELECT 1 FROM public.project_papers pp
                          WHERE pp.paper_id = p.id AND public.can_access_project(pp.project_id)
                      )
                  )
            )
        );
        """
    )
    op.execute(
        """
        CREATE POLICY document_chunks_write ON document_chunks FOR ALL USING (
            EXISTS (
                SELECT 1 FROM public.papers p
                WHERE p.id = document_chunks.paper_id AND p.uploaded_by = public.current_actor_uid()
            )
        ) WITH CHECK (
            EXISTS (
                SELECT 1 FROM public.papers p
                WHERE p.id = document_chunks.paper_id AND p.uploaded_by = public.current_actor_uid()
            )
        );
        """
    )

    # chemicals RLS (authenticated users only)
    op.execute("CREATE POLICY chemicals_auth_select ON chemicals FOR SELECT USING (public.current_actor_uid() IS NOT NULL);")
    op.execute("CREATE POLICY chemicals_auth_insert ON chemicals FOR INSERT WITH CHECK (public.current_actor_uid() IS NOT NULL);")

    # Child tables scoped through parent FK -> project_id
    child_parent_map = {
        "dataset_versions": ("datasets", "dataset_id"),
        "reaction_components": ("reactions", "reaction_id"),
        "hypothesis_versions": ("hypotheses", "hypothesis_id"),
        "experiment_results": ("experiments", "experiment_id"),
        "recommendations": ("optimization_runs", "optimization_run_id"),
    }
    for child, (parent, fk_col) in child_parent_map.items():
        op.execute(
            f"""
            CREATE POLICY {child}_select ON {child} FOR SELECT USING (
                EXISTS (
                    SELECT 1 FROM public.{parent} pr
                    WHERE pr.id = {child}.{fk_col} AND public.can_access_project(pr.project_id)
                )
            );
            """
        )
        op.execute(
            f"""
            CREATE POLICY {child}_write ON {child} FOR ALL USING (
                EXISTS (
                    SELECT 1 FROM public.{parent} pr
                    WHERE pr.id = {child}.{fk_col} AND public.can_write_project(pr.project_id)
                )
            ) WITH CHECK (
                EXISTS (
                    SELECT 1 FROM public.{parent} pr
                    WHERE pr.id = {child}.{fk_col} AND public.can_write_project(pr.project_id)
                )
            );
            """
        )

    # background_jobs RLS
    op.execute(
        """
        CREATE POLICY background_jobs_select ON background_jobs FOR SELECT USING (
            (project_id IS NOT NULL AND public.can_access_project(project_id))
            OR created_by = public.current_actor_uid()
        );
        """
    )
    op.execute(
        """
        CREATE POLICY background_jobs_write ON background_jobs FOR ALL USING (
            (project_id IS NOT NULL AND public.can_write_project(project_id))
            OR created_by = public.current_actor_uid()
        ) WITH CHECK (
            (project_id IS NOT NULL AND public.can_write_project(project_id))
            OR created_by = public.current_actor_uid()
        );
        """
    )


def downgrade() -> None:
    all_tables = (
        "background_jobs",
        "research_reports",
        "recommendations",
        "optimization_runs",
        "model_versions",
        "evidence_references",
        "experiment_results",
        "experiments",
        "hypothesis_versions",
        "hypotheses",
        "reaction_components",
        "reactions",
        "dataset_versions",
        "datasets",
        "chemicals",
        "extracted_findings",
        "document_chunks",
        "document_jobs",
        "project_papers",
        "papers",
        "research_questions",
        "research_projects",
        "users",
    )
    for tbl in all_tables:
        op.execute(f"ALTER TABLE IF EXISTS {tbl} DISABLE ROW LEVEL SECURITY;")

    # Drop tables (cascading associated policies and indexes)
    for tbl in all_tables:
        op.drop_table(tbl)

    op.execute("DROP FUNCTION IF EXISTS public.can_write_project(uuid);")
    op.execute("DROP FUNCTION IF EXISTS public.can_access_project(uuid);")
    op.execute("DROP FUNCTION IF EXISTS public.is_project_owner(uuid);")

    op.execute("DROP TYPE IF EXISTS evidence_type_enum;")
    op.execute("DROP TYPE IF EXISTS project_visibility_enum;")
    op.execute("DROP TYPE IF EXISTS user_role_enum;")

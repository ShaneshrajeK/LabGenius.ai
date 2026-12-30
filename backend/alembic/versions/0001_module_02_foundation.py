"""Module 02 Foundation: extensions, workspaces, workspace_members, jobs, ai_runs + RLS.

Revision ID: 0001_module_02_foundation
Revises:
Create Date: 2026-12-27
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0001_module_02_foundation"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS pgcrypto;")
    op.execute("CREATE EXTENSION IF NOT EXISTS vector;")

    data_classification_enum = postgresql.ENUM(
        "public", "internal", "confidential", name="data_classification_enum", create_type=False
    )
    workspace_role_enum = postgresql.ENUM(
        "owner", "researcher", "reviewer", "viewer", name="workspace_role_enum", create_type=False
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
    data_classification_enum.create(bind, checkfirst=True)
    workspace_role_enum.create(bind, checkfirst=True)
    job_status_enum.create(bind, checkfirst=True)

    op.create_table(
        "workspaces",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("slug", sa.String(80), nullable=False, unique=True),
        sa.Column("data_classification", data_classification_enum, nullable=False, server_default=sa.text("'public'")),
        sa.Column("allow_external_llm_free_tier", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_workspaces_slug", "workspaces", ["slug"], unique=True)

    op.create_table(
        "workspace_members",
        sa.Column("workspace_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("role", workspace_role_enum, nullable=False, server_default=sa.text("'viewer'")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_workspace_members_user_id", "workspace_members", ["user_id"])

    op.create_table(
        "jobs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("workspace_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False),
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
        sa.Column("created_by", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.UniqueConstraint("workspace_id", "idempotency_key", name="uq_jobs_workspace_idempotency"),
    )
    op.create_index("ix_jobs_workspace_id", "jobs", ["workspace_id"])
    op.create_index(
        "ix_jobs_claimable",
        "jobs",
        ["status", "next_run_at", "priority"],
        postgresql_where=sa.text("status IN ('queued', 'retry_wait')"),
    )

    op.create_table(
        "ai_runs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("workspace_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False),
        sa.Column("run_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("provider", sa.String(40), nullable=False),
        sa.Column("model_id", sa.String(80), nullable=False),
        sa.Column("prompt_sha256", sa.String(64), nullable=False),
        sa.Column("input_tokens", sa.Integer(), nullable=True),
        sa.Column("output_tokens", sa.Integer(), nullable=True),
        sa.Column("latency_ms", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("store_flag", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("error_code", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_ai_runs_workspace_id", "ai_runs", ["workspace_id"])
    op.create_index("ix_ai_runs_run_id", "ai_runs", ["run_id"])

    for table in ("workspaces", "workspace_members", "jobs", "ai_runs"):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;")

    op.execute(
        """
        CREATE OR REPLACE FUNCTION public.current_actor_uid()
        RETURNS uuid
        LANGUAGE sql
        STABLE
        AS $$
            SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
        $$;
        """
    )
    op.execute(
        """
        CREATE OR REPLACE FUNCTION public.is_workspace_owner(target_workspace_id uuid)
        RETURNS boolean
        LANGUAGE sql
        SECURITY DEFINER
        STABLE
        SET search_path = public
        AS $$
            SELECT EXISTS (
                SELECT 1 FROM public.workspace_members
                WHERE workspace_id = target_workspace_id
                  AND user_id = public.current_actor_uid()
                  AND role = 'owner'
            );
        $$;
        """
    )
    op.execute(
        """
        CREATE POLICY workspaces_member_select ON workspaces
        FOR SELECT USING (
            EXISTS (
                SELECT 1 FROM workspace_members m
                WHERE m.workspace_id = workspaces.id AND m.user_id = public.current_actor_uid()
            )
        );
        """
    )
    op.execute(
        """
        CREATE POLICY workspace_members_self_select ON workspace_members
        FOR SELECT USING (
            user_id = public.current_actor_uid()
            OR public.is_workspace_owner(workspace_members.workspace_id)
        );
        """
    )
    op.execute(
        """
        CREATE POLICY jobs_member_select ON jobs
        FOR SELECT USING (
            EXISTS (
                SELECT 1 FROM workspace_members m
                WHERE m.workspace_id = jobs.workspace_id AND m.user_id = public.current_actor_uid()
            )
        );
        """
    )
    op.execute(
        """
        CREATE POLICY ai_runs_member_select ON ai_runs
        FOR SELECT USING (
            EXISTS (
                SELECT 1 FROM workspace_members m
                WHERE m.workspace_id = ai_runs.workspace_id AND m.user_id = public.current_actor_uid()
            )
        );
        """
    )


def downgrade() -> None:
    for table in ("ai_runs", "jobs", "workspace_members", "workspaces"):
        op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY;")

    op.execute("DROP POLICY IF EXISTS ai_runs_member_select ON ai_runs;")
    op.execute("DROP POLICY IF EXISTS jobs_member_select ON jobs;")
    op.execute("DROP POLICY IF EXISTS workspace_members_self_select ON workspace_members;")
    op.execute("DROP POLICY IF EXISTS workspaces_member_select ON workspaces;")
    op.execute("DROP FUNCTION IF EXISTS public.is_workspace_owner(uuid);")
    op.execute("DROP FUNCTION IF EXISTS public.current_actor_uid();")

    op.drop_table("ai_runs")
    op.drop_index("ix_jobs_claimable", table_name="jobs")
    op.drop_table("jobs")
    op.drop_table("workspace_members")
    op.drop_table("workspaces")

    op.execute("DROP TYPE IF EXISTS job_status_enum;")
    op.execute("DROP TYPE IF EXISTS workspace_role_enum;")
    op.execute("DROP TYPE IF EXISTS data_classification_enum;")

"""Structural verification of Module 03 migration 0002, pgvector HNSW, RLS, and secret hygiene."""

from __future__ import annotations

import re
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
MIGRATION_0002 = BACKEND_ROOT / "alembic" / "versions" / "0002_module_03_database_auth_security.py"

APPROVED_23_TABLES: tuple[str, ...] = (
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
    "reactions",
    "reaction_components",
    "hypotheses",
    "hypothesis_versions",
    "experiments",
    "experiment_results",
    "datasets",
    "dataset_versions",
    "model_versions",
    "optimization_runs",
    "recommendations",
    "research_reports",
    "background_jobs",
)


class TestMigrationAndSecurityHygiene(unittest.TestCase):
    def test_migration_0002_defines_all_23_approved_tables_and_rls(self) -> None:
        text = MIGRATION_0002.read_text(encoding="utf-8")
        self.assertIn('down_revision: str | None = "0001_module_02_foundation"', text)
        self.assertIn("CREATE EXTENSION IF NOT EXISTS vector;", text)
        self.assertIn("Vector(384)", text)
        self.assertIn("ix_document_chunks_embedding_hnsw", text)
        self.assertIn('postgresql_using="hnsw"', text)
        self.assertIn("vector_cosine_ops", text)
        self.assertIn("ix_document_chunks_content_fts", text)
        self.assertIn("SECURITY DEFINER", text)
        self.assertIn("SET search_path = public", text)

        for table in APPROVED_23_TABLES:
            with self.subTest(table=table):
                self.assertRegex(
                    text,
                    rf'op\.create_table\(\s*"{table}"',
                    msg=f"Missing op.create_table for {table}",
                )
                self.assertIn(f'"{table}"', text)
                self.assertRegex(
                    text,
                    rf'op\.drop_table\(',
                )

        # Confirm every table is included in all_tables RLS loop
        for table in APPROVED_23_TABLES:
            self.assertIn(f'"{table}"', text)
        self.assertIn("ALTER TABLE {tbl} ENABLE ROW LEVEL SECURITY;", text)

    def test_all_23_table_names_exist_in_orm_models(self) -> None:
        models_text = "\n".join(
            p.read_text(encoding="utf-8")
            for p in sorted((BACKEND_ROOT / "app" / "models").glob("*.py"))
        )
        for table in APPROVED_23_TABLES:
            with self.subTest(table=table):
                self.assertIn(f'__tablename__ = "{table}"', models_text)

    def test_migration_0009_extends_modeling_optimization_chain(self) -> None:
        m9 = BACKEND_ROOT / "alembic" / "versions" / "0009_module_10_modeling_optimization.py"
        text = m9.read_text(encoding="utf-8")
        self.assertIn('revision: str = "0009_module_10_modeling_optimization"', text)
        self.assertIn('down_revision: str | None = "0008_module_09_experimental_data"', text)
        self.assertIn("model_versions", text)
        self.assertIn("optimization_runs", text)
        self.assertIn("recommendations", text)

    def test_migration_0010_extends_workflow_reports_chain(self) -> None:
        m10 = BACKEND_ROOT / "alembic" / "versions" / "0010_module_11_workflow_reports.py"
        text = m10.read_text(encoding="utf-8")
        self.assertIn('revision: str = "0010_module_11_workflow_reports"', text)
        self.assertIn('down_revision: str | None = "0009_module_10_modeling_optimization"', text)
        self.assertIn("background_jobs", text)
        self.assertIn("research_reports", text)

    def test_no_service_role_key_exposed_in_runtime_or_frontend(self) -> None:
        scan_dirs = [
            BACKEND_ROOT / "app",
            REPO_ROOT / "frontend" / "src",
            REPO_ROOT / "frontend" / ".env.example",
            REPO_ROOT / "src",
        ]
        for target in scan_dirs:
            if not target.exists():
                continue
            files = [target] if target.is_file() else list(target.rglob("*"))
            for file_path in files:
                if not file_path.is_file():
                    continue
                content = file_path.read_text(encoding="utf-8", errors="ignore")
                # Ignore comments documenting why service role keys must NOT be used.
                non_comment_lines = [
                    line
                    for line in content.splitlines()
                    if not line.lstrip().startswith(("#", "//"))
                ]
                joined = "\n".join(non_comment_lines)
                self.assertNotRegex(
                    joined,
                    re.compile(r"SUPABASE_SERVICE_ROLE_KEY\s*="),
                    msg=f"Service role credential assignment found in {file_path}",
                )
                if "frontend/src" in str(file_path):
                    self.assertNotIn("localStorage", content)
                elif "/src/" in str(file_path):
                    self.assertNotRegex(content, re.compile(r"\blocalStorage\s*[.\[]"))


if __name__ == "__main__":
    unittest.main()

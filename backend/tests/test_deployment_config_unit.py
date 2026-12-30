"""Unit checks verifying Module 12 deployment manifests, 11-screen frontend wiring, Plotly integration, and security hygiene."""

from __future__ import annotations

import json
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent


class TestModule12DeploymentAndFrontendStructure(unittest.TestCase):
    def test_deployment_manifests_exist_and_are_valid(self) -> None:
        vercel_path = REPO_ROOT / "frontend" / "vercel.json"
        self.assertTrue(vercel_path.is_file(), "Missing frontend/vercel.json")
        vercel = json.loads(vercel_path.read_text(encoding="utf-8"))
        self.assertEqual(vercel.get("framework"), "nextjs")
        headers_str = json.dumps(vercel.get("headers", []))
        self.assertIn("X-Content-Type-Options", headers_str)
        self.assertIn("Referrer-Policy", headers_str)

        railway_path = BACKEND_ROOT / "railway.toml"
        self.assertTrue(railway_path.is_file(), "Missing backend/railway.toml")
        railway_txt = railway_path.read_text(encoding="utf-8")
        self.assertIn('builder = "DOCKERFILE"', railway_txt)
        self.assertIn('healthcheckPath = "/api/v1/health/live"', railway_txt)
        self.assertIn('startCommand = "sh start.sh"', railway_txt)

        start_sh = (BACKEND_ROOT / "start.sh").read_text(encoding="utf-8")
        self.assertIn("alembic upgrade head", start_sh)
        self.assertIn("uvicorn app.main:app", start_sh)
        self.assertIn("--proxy-headers", start_sh)

        dockerfile = (BACKEND_ROOT / "Dockerfile").read_text(encoding="utf-8")
        self.assertIn("COPY start.sh", dockerfile)
        self.assertIn('CMD ["sh", "start.sh"]', dockerfile)

    def test_supabase_storage_rls_sql_defines_private_buckets_and_owner_policies(self) -> None:
        sql_path = REPO_ROOT / "infrastructure" / "supabase" / "storage_and_rls.sql"
        self.assertTrue(sql_path.is_file(), "Missing infrastructure/supabase/storage_and_rls.sql")
        sql = sql_path.read_text(encoding="utf-8")
        self.assertIn("'labgenius-papers'", sql)
        self.assertIn("'labgenius-datasets'", sql)
        self.assertIn("ENABLE ROW LEVEL SECURITY", sql)
        self.assertIn("auth.uid()::text", sql)
        self.assertIn("52428800", sql)

    def test_frontend_package_and_all_11_screens_integrated_with_plotly(self) -> None:
        pkg = json.loads((REPO_ROOT / "frontend" / "package.json").read_text(encoding="utf-8"))
        deps = pkg.get("dependencies", {})
        self.assertIn("plotly.js-dist-min", deps)
        self.assertIn("lucide-react", deps)
        self.assertIn("next", deps)

        shell_txt = (
            REPO_ROOT / "frontend" / "src" / "components" / "AuthProjectPanel.tsx"
        ).read_text(encoding="utf-8")
        expected_screens = (
            "dashboard",
            "auth",
            "workspace",
            "literature",
            "evidence",
            "hypotheses",
            "designer",
            "analysis",
            "optimization",
            "reports",
            "settings",
        )
        self.assertIn("nav-screen-${screen.id}", shell_txt)
        for screen_id in expected_screens:
            with self.subTest(screen_id=screen_id):
                self.assertIn(f'id: "{screen_id}"', shell_txt)

        plotly_wrapper = (
            REPO_ROOT / "frontend" / "src" / "components" / "charts" / "PlotlyChart.tsx"
        ).read_text(encoding="utf-8")
        self.assertIn('import("plotly.js-dist-min")', plotly_wrapper)

        for chart_consumer in (
            REPO_ROOT / "frontend" / "src" / "components" / "dashboard" / "DashboardOverview.tsx",
            REPO_ROOT / "frontend" / "src" / "components" / "optimization" / "OptimizationWorkbench.tsx",
            REPO_ROOT / "frontend" / "src" / "components" / "datasets" / "ExperimentalDataWorkbench.tsx",
        ):
            self.assertIn("PlotlyChart", chart_consumer.read_text(encoding="utf-8"))

        settings_txt = (
            REPO_ROOT / "frontend" / "src" / "components" / "settings" / "SettingsPanel.tsx"
        ).read_text(encoding="utf-8")
        self.assertIn("Vercel", settings_txt)
        self.assertIn("Railway", settings_txt)
        self.assertIn("Supabase", settings_txt)

    def test_e2e_and_ci_files_present(self) -> None:
        self.assertTrue((BACKEND_ROOT / "tests" / "test_module12_e2e_acceptance.py").is_file())
        self.assertTrue((REPO_ROOT / "frontend" / "tests" / "e2e" / "module12-e2e.spec.ts").is_file())
        self.assertTrue((REPO_ROOT / "docs" / "module-12-deployment-and-acceptance.md").is_file())


if __name__ == "__main__":
    unittest.main()

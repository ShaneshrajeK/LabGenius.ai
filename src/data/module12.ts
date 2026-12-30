export interface PlatformScreenSpec {
  id: string;
  name: string;
  components: string;
  endpoints: string;
}

export interface DeploymentTargetSpec {
  provider: string;
  role: string;
  configPath: string;
  freeTierLimits: string;
}

export interface AcceptanceStepSpec {
  step: number;
  title: string;
  module: string;
  verifiedBy: string;
}

export const MODULE_12_SCREENS: ReadonlyArray<PlatformScreenSpec> = [
  {
    id: "dashboard",
    name: "1. Dashboard",
    components: "DashboardOverview + PlotlyChart",
    endpoints: "GET /api/v1/projects, /datasets, /models, /optimization/runs, /workflows, /reports",
  },
  {
    id: "auth",
    name: "2. Authentication",
    components: "AuthProjectPanel (in-memory JWT)",
    endpoints: "POST /api/v1/auth/register, /login, /logout, GET /session",
  },
  {
    id: "workspace",
    name: "3. Research Project Workspace",
    components: "ProjectManagementWorkbench, ObjectiveAndQuestionsEditor",
    endpoints: "POST/GET/PATCH /api/v1/projects, /archive, /restore, /questions",
  },
  {
    id: "literature",
    name: "4. Literature Explorer",
    components: "LiteratureExplorer + DocumentExtractionWorkbench",
    endpoints: "GET /api/v1/literature/search, POST /papers, /documents/upload, PATCH /findings/{id}/verify",
  },
  {
    id: "evidence",
    name: "5. Evidence Explorer",
    components: "EvidenceExplorer (BGE-small 384d + pgvector)",
    endpoints: "GET /retrieval/model-info, POST /retrieval/index, /search, /evaluate",
  },
  {
    id: "hypotheses",
    name: "6. Hypothesis Lab",
    components: "ChemicalIntelligenceViewer + HypothesisLab",
    endpoints: "POST /chemistry/analyze, /reactions, /hypotheses/generate, /versions/{vid}/review",
  },
  {
    id: "designer",
    name: "7. Experiment Designer",
    components: "ExperimentSchemaEditor + WorkflowReportWorkbench(workflow)",
    endpoints: "PUT /projects/{id}/experiment-schema, POST /workflows/start, /approvals",
  },
  {
    id: "analysis",
    name: "8. Experiment Analysis",
    components: "ExperimentalDataWorkbench + PlotlyChart",
    endpoints: "POST /datasets/upload, /validate, /versions, POST /experiments, /results",
  },
  {
    id: "optimization",
    name: "9. Optimization Recommendations",
    components: "OptimizationWorkbench + 3x PlotlyChart",
    endpoints: "POST /models/train, /optimization/runs, /benchmark, /recommendations/{id}/review",
  },
  {
    id: "reports",
    name: "10. Research Reports",
    components: "WorkflowReportWorkbench(reports)",
    endpoints: "POST /reports/generate, GET /reports/{id}/export?format=markdown|json",
  },
  {
    id: "settings",
    name: "11. Settings",
    components: "SettingsPanel (public diagnostics + poll interval)",
    endpoints: "GET /api/v1/health, /api/v1/health/ready, /api/v1/docs",
  },
];

export const DEPLOYMENT_TARGETS: ReadonlyArray<DeploymentTargetSpec> = [
  {
    provider: "Vercel",
    role: "Next.js 15 Frontend",
    configPath: "frontend/vercel.json",
    freeTierLimits:
      "Hobby plan is non-commercial personal use only; Pro required for commercial deployments. 300s max serverless duration, 100 GB bandwidth/mo.",
  },
  {
    provider: "Railway",
    role: "FastAPI + Python Scientific Backend",
    configPath: "backend/railway.toml + backend/start.sh",
    freeTierLimits:
      "30-day $5 trial transitions to Free ($5/mo credit): max 3 services, 0.5 GB (505 MB) RAM & 1 vCPU/service, sleeps after 5-10m inactivity. Heavy BGE-small PyTorch + RDKit + scikit-learn runtime may require Hobby/Pro RAM (>505 MB).",
  },
  {
    provider: "Supabase",
    role: "PostgreSQL 16 + pgvector + Auth + Storage",
    configPath: "infrastructure/supabase/storage_and_rls.sql",
    freeTierLimits:
      "500 MB DB cap, 1 GB storage (50 MB max single file), 5 GB egress, auto-pauses after 7 consecutive days of zero DB requests, no daily backups or PITR.",
  },
  {
    provider: "Google Gemini API",
    role: "Server-Side Extraction & Hypothesis Synthesis",
    configPath: "backend/app/services/gemini_extractor.py",
    freeTierLimits:
      "Free tier enforces strict RPM/TPM/RPD rate caps resetting midnight PT (HTTP 429 bursts possible); paid billing tier removes training-data retention on prompts.",
  },
];

export const ACCEPTANCE_CHECKLIST_STEPS: ReadonlyArray<AcceptanceStepSpec> = [
  { step: 1, title: "Register & log in", module: "M03", verifiedBy: "test_module12_e2e_acceptance + Playwright" },
  { step: 2, title: "Create project & define schema", module: "M04", verifiedBy: "test_module12_e2e_acceptance + Playwright" },
  { step: 3, title: "Search literature & link paper", module: "M05", verifiedBy: "test_module12_e2e_acceptance (HTTPX)" },
  { step: 4, title: "Upload PDF & extract findings", module: "M06", verifiedBy: "test_module12_e2e_acceptance (PyMuPDF+Gemini mock)" },
  { step: 5, title: "Verify findings & query pgvector evidence", module: "M07", verifiedBy: "test_module12_e2e_acceptance + Playwright" },
  { step: 6, title: "Generate & approve RDKit-grounded hypothesis", module: "M08", verifiedBy: "test_module12_e2e_acceptance + Playwright" },
  { step: 7, title: "Upload experimental CSV (synthetic test fixture)", module: "M09", verifiedBy: "test_module12_e2e_acceptance + Playwright" },
  { step: 8, title: "Train Dummy, Random Forest & GP models", module: "M10", verifiedBy: "test_module12_e2e_acceptance + Playwright" },
  { step: 9, title: "Run constrained Bayesian Optimization", module: "M10", verifiedBy: "test_module12_e2e_acceptance + Playwright" },
  { step: 10, title: "Verify BO vs Random Search benchmark", module: "M10", verifiedBy: "test_module12_e2e_acceptance" },
  { step: 11, title: "Enter wet-lab observation & attach outcome", module: "M09/10", verifiedBy: "test_module12_e2e_acceptance + Playwright" },
  { step: 12, title: "Run second optimization cycle", module: "M10/11", verifiedBy: "test_module12_e2e_acceptance" },
  { step: 13, title: "Generate & export epistemic research report", module: "M11", verifiedBy: "test_module12_e2e_acceptance + Playwright" },
];

export const MODULE_12_FILES: ReadonlyArray<{ path: string; layer: string; role: string }> = [
  { path: "frontend/src/components/charts/PlotlyChart.tsx", layer: "Frontend Charts", role: "SSR-safe dynamic plotly.js-dist-min wrapper with ResizeObserver" },
  { path: "frontend/src/components/dashboard/DashboardOverview.tsx", layer: "Screen 1", role: "Project KPIs and Plotly surrogate/BO summary charts" },
  { path: "frontend/src/components/settings/SettingsPanel.tsx", layer: "Screen 11", role: "Public config diagnostics, readiness check, job poll interval, free-tier guardrails" },
  { path: "frontend/src/components/AuthProjectPanel.tsx", layer: "App Shell", role: "Unified 11-screen LABGENIUS workspace shell + bounded job poller" },
  { path: "frontend/vercel.json", layer: "Deploy (Vercel)", role: "Next.js build config and strict security headers" },
  { path: "backend/railway.toml", layer: "Deploy (Railway)", role: "Dockerfile builder and /api/v1/health/live check" },
  { path: "backend/start.sh", layer: "Deploy (Railway)", role: "Bounded worker startup + optional Alembic boot migration" },
  { path: "infrastructure/supabase/storage_and_rls.sql", layer: "Deploy (Supabase)", role: "Private Storage buckets + owner-only storage.objects RLS" },
  { path: "backend/tests/test_module12_e2e_acceptance.py", layer: "E2E Tests", role: "13-step FastAPI/HTTPX full acceptance flow with synthetic fixtures" },
  { path: "frontend/tests/e2e/module12-e2e.spec.ts", layer: "Playwright E2E", role: "Browser walkthrough across all 11 screens & Plotly visualizations" },
  { path: "docs/module-12-deployment-and-acceptance.md", layer: "Deliverables", role: "Cloud setup, migrations, testing report, known limits & acceptance checklist" },
];

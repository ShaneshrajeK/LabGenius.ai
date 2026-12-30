export interface Module11EndpointSpec {
  method: "GET" | "POST" | "PATCH";
  path: string;
  authz: string;
  detail: string;
}

export interface Module11FileSpec {
  path: string;
  layer: string;
  role: string;
}

export const WORKFLOW_NODE_DEFS: ReadonlyArray<{
  id: string;
  step: number;
  label: string;
  description: string;
}> = [
  { id: "research_input_validation", step: 1, label: "Research Input Validation", description: "Validates research objective, parameter schema, and research questions." },
  { id: "literature_discovery", step: 2, label: "Literature Discovery", description: "Audits linked OpenAlex/Crossref papers and DOI provenance." },
  { id: "document_processing", step: 3, label: "Document Processing", description: "Verifies PDF page extraction jobs and chunked passages." },
  { id: "scientific_information_extraction", step: 4, label: "Scientific Information Extraction", description: "Collects structured yield/catalyst/temperature findings and flags critical pending items." },
  { id: "evidence_validation", step: 5, label: "Evidence Validation", description: "Cross-checks evidence references and routes critical unverified claims for review." },
  { id: "context_construction", step: 6, label: "Context Construction", description: "Assembles grounded context while keeping AI claims separate from direct evidence." },
  { id: "hypothesis_generation", step: 7, label: "Hypothesis Generation", description: "Drafts or selects structured hypotheses with explicit falsification criteria." },
  { id: "human_approval", step: 8, label: "Human Approval", description: "Blocking interrupt requiring researcher verification of critical findings and hypotheses." },
  { id: "experimental_dataset_loading", step: 9, label: "Experimental Dataset Loading", description: "Locks immutable dataset_version_id and SHA-256 snapshot for modeling." },
  { id: "data_validation", step: 10, label: "Data Validation", description: "Rejects model-predicted or AI-interpreted rows from ground-truth training." },
  { id: "model_training", step: 11, label: "Model Training", description: "Trains Dummy, RandomForest, and GaussianProcess models without leakage." },
  { id: "experiment_optimization", step: 12, label: "Experiment Optimization", description: "Runs Bayesian Expected Improvement + Random Search baseline benchmark." },
  { id: "recommendation_review", step: 13, label: "Recommendation Review", description: "Blocking interrupt requiring researcher review; never claims unexecuted wet-lab trials." },
  { id: "result_ingestion", step: 14, label: "Result Ingestion", description: "Checks for lab-observed results and optionally loops back to Model Training." },
  { id: "report_generation", step: 15, label: "Report Generation", description: "Compiles 11-section epistemic report with SHA-256 manifest and export." },
];

export const MODULE_11_ENDPOINTS: Module11EndpointSpec[] = [
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/workflows/start",
    authz: "Authenticated Owner",
    detail: "Starts a 15-node LangGraph workflow with project-scoped idempotency and PostgreSQL checkpoints.",
  },
  {
    method: "GET",
    path: "/api/v1/projects/{project_id}/workflows/jobs",
    authz: "Authenticated Owner",
    detail: "Lists persisted background workflow jobs, progress percentages, and checkpoint references.",
  },
  {
    method: "GET",
    path: "/api/v1/projects/{project_id}/workflows/jobs/{job_id}",
    authz: "Authenticated Owner",
    detail: "Retrieves full node execution history, pending human approvals, and PostgreSQL checkpoint state.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/workflows/jobs/{job_id}/pause",
    authz: "Authenticated Owner",
    detail: "Pauses an active or queued workflow run safely at its latest node checkpoint.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/workflows/jobs/{job_id}/resume",
    authz: "Authenticated Owner",
    detail: "Resumes from checkpoint after pause/sleep; enforces 409 APPROVAL_REQUIRED if gates remain pending.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/workflows/jobs/{job_id}/retry",
    authz: "Authenticated Owner",
    detail: "Retries transient failure states (`retry_wait` / `failed`) respecting bounded max_attempts.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/workflows/jobs/{job_id}/cancel",
    authz: "Authenticated Owner",
    detail: "Cancels non-terminal workflow execution cleanly and preserves audit trail.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/workflows/jobs/{job_id}/approve",
    authz: "Authenticated Owner",
    detail: "Records researcher decision for hypotheses, critical extraction corrections, or recommendations.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/reports/generate",
    authz: "Authenticated Owner",
    detail: "Generates 11-section reproducible research report separating observed vs AI vs model predictions.",
  },
  {
    method: "GET",
    path: "/api/v1/projects/{project_id}/reports/{report_id}/export",
    authz: "Authenticated Owner",
    detail: "Exports reproducible research report as Markdown (.md) or canonical JSON (.json).",
  },
];

export const MODULE_11_FILES: Module11FileSpec[] = [
  {
    path: "backend/alembic/versions/0010_module_11_workflow_reports.py",
    layer: "Database",
    role: "Adds workflow thread/checkpoint metadata to background_jobs and SHA-256 epistemic sections to research_reports.",
  },
  {
    path: "backend/app/core/workflow_engine.py",
    layer: "Workflow Core",
    role: "15-node LangGraph StateGraph topology, deterministic PostgreSQL checkpoint refs, conditional edges, and report synthesizer.",
  },
  {
    path: "backend/app/services/workflow/orchestrator.py",
    layer: "Orchestrator",
    role: "Bounded step execution, human approval enforcement, transient retries, pause/resume, and report generation.",
  },
  {
    path: "backend/app/api/v1/workflows.py",
    layer: "FastAPI Routes",
    role: "Owner-scoped /workflows/* and /reports/* REST APIs with Markdown/JSON export.",
  },
  {
    path: "frontend/src/components/workflow/WorkflowReportWorkbench.tsx",
    layer: "Next.js UI",
    role: "15-node stepper, job checkpoint inspector, human approval queue, and epistemic report viewer/exporter.",
  },
];

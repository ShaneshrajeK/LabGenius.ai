export interface Module09EndpointDoc {
  method: "GET" | "POST";
  path: string;
  authz: string;
  detail: string;
}

export interface Module09FileDoc {
  path: string;
  layer: string;
  role: string;
}

export const MODULE_09_PROVENANCE_SPECS = [
  {
    key: "published_experimental",
    label: "Published Experimental Observations",
    evidenceType: "observed",
    rule: "Peer-reviewed / benchmark dataset observations; never silently merged with in-house lab trials.",
  },
  {
    key: "user_entered",
    label: "User-Entered Experimental Observations",
    evidenceType: "observed",
    rule: "Primary wet-lab CSV uploads and manual bench notebook measurements recorded by project researchers.",
  },
  {
    key: "simulated",
    label: "Simulated Observations",
    evidenceType: "simulated",
    rule: "DFT, MD, or kinetic simulator outputs; isolated from empirical observations.",
  },
  {
    key: "ai_interpreted",
    label: "AI-Generated Interpretations",
    evidenceType: "ai_interpreted",
    rule: "LLM-derived annotations or synthesis summaries; blocked from silent promotion to observed data.",
  },
  {
    key: "model_predicted",
    label: "Model Predictions",
    evidenceType: "predicted",
    rule: "Surrogate / Bayesian acquisition predictions; never mixed into training ground truth without explicit wet-lab outcome.",
  },
] as const;

export const MODULE_09_ENDPOINTS: Module09EndpointDoc[] = [
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/datasets/upload",
    authz: "Owner / Researcher",
    detail:
      "Validates UTF-8 CSV, preserves raw file in private Supabase Storage, and creates immutable v1-original snapshot without deleting outliers or missing values.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/datasets/{dataset_id}/validate",
    authz: "Project Read",
    detail:
      "Runs non-destructive schema mapping, physical unit normalization, missingness, duplicate, IQR/MAD outlier, and invalid categorical combination validation.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/datasets/{dataset_id}/versions",
    authz: "Owner / Researcher",
    detail:
      "Applies explicit researcher-controlled handling (keep, impute, winsorize, exclude) to produce immutable processed version vN with SHA-256 config hash.",
  },
  {
    method: "GET",
    path: "/api/v1/projects/{project_id}/datasets/{dataset_id}/reproduce/{version_id}",
    authz: "Project Read",
    detail:
      "Re-executes stored processing_config from parent version and verifies byte-identical SHA-256 output checksum.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/experiments",
    authz: "Owner / Researcher",
    detail:
      "Creates manual experiment record tagged with strict 5-way provenance_category and schema snapshot.",
  },
  {
    method: "POST",
    path: "/api/v1/projects/{project_id}/experiments/{experiment_id}/results",
    authz: "Owner / Researcher",
    detail:
      "Records structured measurements validated against project experiment_schema, converting compatible units and flagging historical outliers.",
  },
];

export const MODULE_09_FILES: Module09FileDoc[] = [
  {
    path: "backend/alembic/versions/0008_module_09_experimental_data.py",
    layer: "Database",
    role: "Extends datasets, dataset_versions, experiments, and experiment_results for immutable versions, validation reports, and 5-way provenance isolation.",
  },
  {
    path: "backend/app/core/dataset_utils.py",
    layer: "Pure Core",
    role: "CSV parser, unit conversion registry, configurable schema validator, IQR/MAD outlier & duplicate detector, and deterministic transformation engine.",
  },
  {
    path: "backend/app/services/datasets/storage.py",
    layer: "Storage Adapter",
    role: "Stores raw original CSV uploads immutably in private Supabase Storage using authenticated user Bearer JWT.",
  },
  {
    path: "backend/app/services/datasets/service.py",
    layer: "Service Layer",
    role: "Orchestrates CSV ingestion, non-destructive validation, immutable v2+ version creation, reproducibility verification, and manual experiments.",
  },
  {
    path: "backend/app/api/v1/datasets.py",
    layer: "API Routes",
    role: "Versioned REST endpoints for dataset upload, validation, version inspection, reproducibility checks, and experiments/results.",
  },
  {
    path: "frontend/src/components/datasets/ExperimentalDataWorkbench.tsx",
    layer: "Next.js UI",
    role: "CSV upload, column mapping, missing-value bars, validation report, version diff, reproducibility verifier, and manual experiment entry.",
  },
];

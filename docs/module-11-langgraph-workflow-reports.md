# Module 11 — LangGraph Research Workflow & Report Generation

## Overview

Module 11 implements a **controlled, deterministic 15-node LangGraph research workflow** (`backend/app/core/workflow_engine.py`, `backend/app/services/workflow/orchestrator.py`) paired with PostgreSQL-persisted resumable background jobs (`background_jobs`) and reproducible scientific research reports (`research_reports`).

No autonomous multi-agent swarms are introduced. Every node transition is typed, bounded, audited, and checkpointed into PostgreSQL (`background_jobs.checkpoint`) after completion.

## Approved 15-Node Graph Topology

1. `research_input_validation` — validates project research objective, experimental variables, and research questions.
2. `literature_discovery` — inspects linked project papers and DOI metadata.
3. `document_processing` — accounts for ingested PDFs (`document_jobs`) and semantic chunks (`document_chunks`).
4. `scientific_information_extraction` — tallies verified vs pending extracted findings and flags critical fields (`reaction_yield`, `temperature`, `catalysts`, `limitations`).
5. `evidence_validation` — evaluates linked `evidence_references` and determines whether human verification is required.
6. `context_construction` — assembles grounded scientific context with strict epistemic tagging.
7. `hypothesis_generation` — prepares or drafts structured hypothesis versions (bounded revision loops only when explicitly triggered).
8. `human_approval` — **blocking human-in-the-loop interrupt** requiring researcher approval for hypotheses and critical scientific extraction corrections.
9. `experimental_dataset_loading` — resolves immutable `dataset_versions` scoped to the project.
10. `data_validation` — enforces provenance separation (blocks `model_predicted` or `ai_interpreted` data from training ground truth).
11. `model_training` — runs Module 10 `DummyRegressor`, `RandomForestRegressor`, and `GaussianProcessRegressor` pipelines with grouped/leakage checks.
12. `experiment_optimization` — runs constrained Bayesian Optimization (GP + Expected Improvement) and random-search benchmark comparison.
13. `recommendation_review` — **blocking human-in-the-loop interrupt** requiring researcher approval of candidate recommendations. Approving a recommendation never marks an experiment as executed until actual laboratory results are recorded.
14. `result_ingestion` — checks whether real wet-lab observations were attached (`actual_observed_value`), optionally branching back to `model_training` (bounded by `workflow_max_optimization_cycles`) when `loop_retrain_if_observed=true`.
15. `report_generation` — compiles all 11 required sections with strict 4-way epistemic separation and deterministic SHA-256 verification.

## Database-Backed Jobs & Free-Tier Infrastructure Semantics

- **Zero Redis or Celery:** Job state, lease TTL (`lease_expires_at`), retry backoff (`retry_wait`), pause/cancel flags, node history, and LangGraph thread checkpoints live directly in PostgreSQL (`background_jobs`, migration `0010_module_11_workflow_reports`).
- **Idempotency:** `POST /api/v1/projects/{project_id}/workflows/start` enforces `project_id + idempotency_key` deduplication (`duplicate_reused=true` on repeat submissions).
- **Railway Free-Tier Reality:** Free-tier containers may sleep or restart between HTTP requests. Because checkpoints flush to PostgreSQL after every node (`ckpt-XX-<hash>`) and execution per HTTP step is bounded (`workflow_max_nodes_per_step`), interrupted jobs resume safely from their exact last completed node via `POST .../resume` or `POST .../retry`.

## Epistemic Separation in Research Reports

Every `research_reports` record exposes 11 structured sections and strictly separates:

1. **Observed Results** (`observed_results`) — `experiment_results` and lab-verified recommendation observations (`actual_observed_value` present).
2. **Researcher Interpretations** (`researcher_interpretations`) — human review notes on verified findings and approved/rejected hypotheses.
3. **AI-Generated Interpretations** (`ai_generated_interpretations`) — Gemini extraction outputs (`is_ai_interpretation=true`) and draft hypothesis statements.
4. **Model Predictions** (`model_predictions`) — surrogate cross-validation metrics and GP Bayesian candidate predictions (mean +/- 95% CI, never marked executed without wet-lab input).

Reports include `dataset_version_ids`, `model_version_ids`, `optimization_run_ids`, `limitations`, `uncertainties`, and a canonical `report_sha256` hash, with Markdown and JSON export at `GET /api/v1/projects/{project_id}/reports/{report_id}/export`.

# Module 04 — Research Project Management

## Overview
Module 04 delivers the research project management subsystem on top of Module 03's database, Supabase Auth, and RLS foundations. It enables authenticated researchers to create, configure, archive, and restore projects, define scientific objectives and structured research questions, build domain-agnostic experiment parameter schemas with strict validation, declare experimental constraints, and track project research history.

## Database Changes (`0003_module_04_project_management.py`)
Extends the approved `research_projects` and `research_questions` tables without introducing unapproved entities:
- `research_projects`:
  - `research_objective` (`TEXT NULL`)
  - `experiment_schema` (`JSONB NOT NULL DEFAULT '{"independent_variables": [], "dependent_variables": [], "constraints": []}'`)
  - `research_history` (`JSONB NOT NULL DEFAULT '[]'`)
  - `archived_at` (`TIMESTAMPTZ NULL`)
  - `ck_research_projects_status` (`status IN ('active', 'archived')`) + `ix_research_projects_status`
- `research_questions`:
  - `rationale` (`TEXT NULL`)
  - `target_metric` (`VARCHAR(120) NULL`)
  - `ck_research_questions_status` (`status IN ('open', 'investigating', 'answered', 'deferred')`)
  - `ck_research_questions_priority` (`priority >= 1 AND priority <= 5`)

## Configurable Experiment Schemas
LABGENIUS does **not** hardcode reaction temperature, catalyst loading, reaction time, or solvent as globally mandatory fields. Each project starts with an empty configurable schema validated by `backend/app/core/schema_validation.py` and Pydantic v2 models in `backend/app/schemas/projects.py`:
- **Variables (`independent` / `dependent`)**: unique lowercase key (`^[a-z][a-z0-9_]{1,63}$`), label, optional `unit`, `required` boolean, and either:
  - `numerical`: finite `min_value` / `max_value` enforcing `min_value < max_value`; forbids `allowed_values`.
  - `categorical`: non-empty unique `allowed_values` list; forbids `min_value` / `max_value`.
- **Constraints**: `id`, `name`, `constraint_type` (`range_bound | linear_sum | exclusion | conditional | custom`), `expression`, and `variable_keys` verified against declared variables.

## Versioned Endpoints (`/api/v1/projects`)
- `GET /api/v1/projects?status=active|archived|all&owned_only=bool`
- `POST /api/v1/projects`
- `GET /api/v1/projects/{project_id}`
- `PATCH /api/v1/projects/{project_id}`
- `PUT /api/v1/projects/{project_id}/schema`
- `POST /api/v1/projects/{project_id}/archive`
- `POST /api/v1/projects/{project_id}/restore`
- `GET /api/v1/projects/{project_id}/history`
- `GET / POST / PATCH / DELETE` on `/api/v1/projects/{project_id}/questions`
- `DELETE /api/v1/projects/{project_id}`

Every mutating route enforces `authorize_project_owner`, records structured `research_history` entries, and emits a security audit log event.

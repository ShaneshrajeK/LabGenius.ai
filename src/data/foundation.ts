export interface SchemaEntitySummary {
  name: string;
  group: "Governance & Jobs" | "Literature & Vector" | "Chemistry & Optimization";
  summary: string;
  keyColumns: string;
  rlsPolicy: string;
}

export interface EndpointSpec {
  id: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  service: "Auth (/api/v1)" | "Projects (/api/v1)" | "Health (/api/v1)" | "Frontend (Next.js)";
  status: "Implemented";
  auth: "Public" | "Bearer JWT";
  requestSummary: string;
  responseSummary: string;
  errorCodes: string;
}

export interface FoundationSafeguard {
  subsystem: string;
  implementation: string;
  verification: string;
}

export interface RepoArtifact {
  path: string;
  layer: "Backend Models & DB" | "Auth & Security" | "Frontend" | "CI & Docs";
  role: string;
}

export interface SetupItem {
  id: string;
  title: string;
  detail: string;
  command?: string;
}

export interface ArchitectureLayer {
  directory: string;
  runtime: string;
  targetHost: string;
  summary: string;
}

export const ARCHITECTURE_LAYERS: ArchitectureLayer[] = [
  {
    directory: "backend/app/models/",
    runtime: "SQLAlchemy 2 + pgvector 0.3+",
    targetHost: "Supabase PostgreSQL",
    summary: "All 23 approved scientific & governance entities with 384-dim Vector column and typed EvidenceType enums.",
  },
  {
    directory: "backend/alembic/",
    runtime: "Revision 0002_module_03_database",
    targetHost: "Session Pooler (:5432)",
    summary: "Enables pgcrypto + vector, HNSW + FTS indexes, and Row-Level Security across all 23 tables.",
  },
  {
    directory: "backend/app/core/ & services/",
    runtime: "Supabase Auth + PyJWT + Rate Limit",
    targetHost: "Railway Free (Docker)",
    summary: "GoTrue REST client (anon key only), JWT verification, project ownership RBAC, upload checks, and audit logs.",
  },
  {
    directory: "frontend/",
    runtime: "Next.js 15 · React 19 · TypeScript",
    targetHost: "Vercel Hobby",
    summary: "Typed /api/v1 auth & project client holding Bearer tokens strictly in React memory (no localStorage tokens).",
  },
];

export const FOUNDATION_SAFEGUARDS: FoundationSafeguard[] = [
  {
    subsystem: "Supabase Auth Integration",
    implementation: "Register, login, refresh, logout, and session validation call Supabase GoTrue with SUPABASE_ANON_KEY only; zero SUPABASE_SERVICE_ROLE_KEY stored or exposed.",
    verification: "Tested via FakeAuthClient and JWTVerifier in backend/tests/test_auth_and_security.py.",
  },
  {
    subsystem: "Project Ownership & Isolation",
    implementation: "Server-side authorize_project_read/owner checks plus PostgreSQL RLS (can_access_project, is_project_owner, can_write_project) block cross-user reads and non-owner mutations.",
    verification: "Cross-user 403/isolation and RLS SQL contract verified in test_auth_and_security.py & test_rls_and_migration_unit.py.",
  },
  {
    subsystem: "pgvector HNSW & Readiness",
    implementation: "document_chunks.embedding vector(384) indexed with HNSW (vector_cosine_ops, m=16, ef_construction=64) + GIN FTS; /api/v1/health/ready verifies pg_extension vector.",
    verification: "Verified in migration 0002 AST/DDL inspection and health readiness tests.",
  },
  {
    subsystem: "Upload Security & Rate Limiting",
    implementation: "50 MB upload cap, traversal filename sanitization, application/pdf MIME & %PDF- magic-byte checks, Path.resolve() confinement, and sliding-window 429 throttling.",
    verification: "Verified locally via python3 -m unittest (test_security_foundations_unit.py).",
  },
  {
    subsystem: "Security Audit Logging",
    implementation: "Records auth events, token rejections, project access denials, rate-limit blocks, and project mutations with sensitive tokens/passwords redacted.",
    verification: "Verified in test_logging_unit.py & test_auth_and_security.py.",
  },
];

export const APPROVED_ENTITIES: SchemaEntitySummary[] = [
  { name: "users", group: "Governance & Jobs", summary: "1:1 identity mapping from Supabase Auth JWT sub UUID.", keyColumns: "id (PK), email (UNIQUE), role, is_active, last_login_at", rlsPolicy: "users_self_select/insert/update (id = current_actor_uid())" },
  { name: "research_projects", group: "Governance & Jobs", summary: "Project ownership boundary, visibility, and classification.", keyColumns: "id (PK), owner_id (FK users), workspace_id, slug (UNIQUE), visibility", rlsPolicy: "SELECT via can_access_project(id); INSERT/UPDATE/DELETE owner only" },
  { name: "research_questions", group: "Governance & Jobs", summary: "Structured scientific questions tied to a research project.", keyColumns: "id (PK), project_id (FK), created_by (FK), question_text, priority", rlsPolicy: "can_access_project(project_id) / can_write_project(project_id)" },
  { name: "papers", group: "Literature & Vector", summary: "Uploaded literature metadata with SHA-256 deduplication checksum.", keyColumns: "id (PK), uploaded_by (FK), title, doi, sha256 (UNIQUE), storage_path", rlsPolicy: "uploaded_by = current_actor_uid() or linked project access" },
  { name: "project_papers", group: "Literature & Vector", summary: "Many-to-many association between research_projects and papers.", keyColumns: "id (PK), project_id (FK), paper_id (FK), UNIQUE(project_id, paper_id)", rlsPolicy: "can_access_project(project_id) / can_write_project(project_id)" },
  { name: "document_jobs", group: "Literature & Vector", summary: "Resumable PDF parsing, chunking, and embedding job state.", keyColumns: "id (PK), project_id (FK), paper_id (FK), status, checkpoint (JSONB)", rlsPolicy: "can_access_project(project_id) / can_write_project(project_id)" },
  { name: "document_chunks", group: "Literature & Vector", summary: "Chunked paper text + 384-dim pgvector embedding + HNSW & FTS indexes.", keyColumns: "id (PK), paper_id (FK), page_num, chunk_index, embedding vector(384)", rlsPolicy: "Scoped via papers ownership or project_papers access" },
  { name: "extracted_findings", group: "Literature & Vector", summary: "AI-extracted claims linked to paper/chunk with verification status.", keyColumns: "id (PK), project_id (FK), paper_id (FK), chunk_id (FK), evidence_type", rlsPolicy: "can_access_project(project_id) / can_write_project(project_id)" },
  { name: "evidence_references", group: "Literature & Vector", summary: "Single-target FK provenance links tying hypotheses to findings, reactions, or results.", keyColumns: "id (PK), project_id (FK), hypothesis_id, target_type, support_stance", rlsPolicy: "can_access_project(project_id) / can_write_project(project_id)" },
  { name: "chemicals", group: "Chemistry & Optimization", summary: "Canonicalized chemical catalog with InChIKey and hazard flags.", keyColumns: "id (PK), name, smiles, canonical_smiles, inchikey (UNIQUE), hazard_flags", rlsPolicy: "Authenticated users only (current_actor_uid() IS NOT NULL)" },
  { name: "datasets", group: "Chemistry & Optimization", summary: "Project-scoped experimental dataset registry (ORD or lab).", keyColumns: "id (PK), project_id (FK), name, source_name, ord_dataset_id, license", rlsPolicy: "can_access_project(project_id) / can_write_project(project_id)" },
  { name: "dataset_versions", group: "Chemistry & Optimization", summary: "Immutable SHA-256 dataset snapshot and split manifest.", keyColumns: "id (PK), dataset_id (FK), version_tag, sha256, row_count, split_manifest", rlsPolicy: "Scoped via datasets.project_id -> can_access_project" },
  { name: "reactions", group: "Chemistry & Optimization", summary: "Normalized chemical reaction observations with proto3 *_specified booleans.", keyColumns: "id (PK), project_id (FK), dataset_version_id, yield_pct, yield_status, evidence_type", rlsPolicy: "can_access_project(project_id) / can_write_project(project_id)" },
  { name: "reaction_components", group: "Chemistry & Optimization", summary: "Reactants, catalysts, ligands, bases, solvents, and products per reaction.", keyColumns: "id (PK), reaction_id (FK), chemical_id (FK), role, amount_value, is_specified", rlsPolicy: "Scoped via reactions.project_id -> can_access_project" },
  { name: "hypotheses", group: "Governance & Jobs", summary: "Project hypotheses tracked with explicit AI vs. verified provenance.", keyColumns: "id (PK), project_id (FK), question_id (FK), title, status, evidence_type", rlsPolicy: "can_access_project(project_id) / can_write_project(project_id)" },
  { name: "hypothesis_versions", group: "Governance & Jobs", summary: "Versioned hypothesis statements with mandatory falsification criteria.", keyColumns: "id (PK), hypothesis_id (FK), version_number, statement, falsification_criteria", rlsPolicy: "Scoped via hypotheses.project_id -> can_access_project" },
  { name: "experiments", group: "Chemistry & Optimization", summary: "Planned or human-approved wet-lab protocols.", keyColumns: "id (PK), project_id (FK), hypothesis_version_id, protocol_spec, approved_by", rlsPolicy: "can_access_project(project_id) / can_write_project(project_id)" },
  { name: "experiment_results", group: "Chemistry & Optimization", summary: "Observed experimental outcomes closing the hypothesis/BO loop.", keyColumns: "id (PK), experiment_id (FK), reaction_id, observed_yield_pct, evidence_type", rlsPolicy: "Scoped via experiments.project_id -> can_access_project" },
  { name: "model_versions", group: "Chemistry & Optimization", summary: "Reproducible surrogate ML model versions with artifact hash & env manifest.", keyColumns: "id (PK), project_id (FK), dataset_version_id, algorithm, metrics, env_manifest", rlsPolicy: "can_access_project(project_id) / can_write_project(project_id)" },
  { name: "optimization_runs", group: "Chemistry & Optimization", summary: "Bayesian optimization campaigns and benchmark results.", keyColumns: "id (PK), project_id (FK), dataset_version_id, model_version_id, acquisition_fn, seed", rlsPolicy: "can_access_project(project_id) / can_write_project(project_id)" },
  { name: "recommendations", group: "Chemistry & Optimization", summary: "Proposed reaction conditions with uncertainty, hazard flags, and approval state.", keyColumns: "id (PK), optimization_run_id (FK), iteration, predicted_mean, predicted_std", rlsPolicy: "Scoped via optimization_runs.project_id -> can_access_project" },
  { name: "research_reports", group: "Governance & Jobs", summary: "Exportable project reports preserving evidence summaries & provenance.", keyColumns: "id (PK), project_id (FK), title, report_markdown, provenance_manifest", rlsPolicy: "can_access_project(project_id) / can_write_project(project_id)" },
  { name: "background_jobs", group: "Governance & Jobs", summary: "DB-backed resumable job queue replacing Redis/Celery with lease checkpoints.", keyColumns: "id (PK), project_id (FK), job_type, idempotency_key, status, checkpoint", rlsPolicy: "can_access_project(project_id) or created_by = current_actor_uid()" },
];

export const ENDPOINT_SPECS: EndpointSpec[] = [
  {
    id: "auth-register",
    method: "POST",
    path: "/api/v1/auth/register",
    service: "Auth (/api/v1)",
    status: "Implemented",
    auth: "Public",
    requestSummary: "{ email, password (>=10 chars w/ letter+digit), full_name? } · rate-limited",
    responseSummary: "201 Created · ApiEnvelope<AuthSessionResponse> + local users row sync",
    errorCodes: "400 REGISTRATION_FAILED · 422 VALIDATION_ERROR · 429 RATE_LIMITED",
  },
  {
    id: "auth-login",
    method: "POST",
    path: "/api/v1/auth/login",
    service: "Auth (/api/v1)",
    status: "Implemented",
    auth: "Public",
    requestSummary: "{ email, password } via Supabase GoTrue password grant · rate-limited",
    responseSummary: "ApiEnvelope<AuthSessionResponse> with access_token, refresh_token, user profile",
    errorCodes: "401 INVALID_CREDENTIALS · 422 VALIDATION_ERROR · 429 RATE_LIMITED",
  },
  {
    id: "auth-refresh",
    method: "POST",
    path: "/api/v1/auth/refresh",
    service: "Auth (/api/v1)",
    status: "Implemented",
    auth: "Public",
    requestSummary: "{ refresh_token } · rate-limited",
    responseSummary: "ApiEnvelope<AuthSessionResponse> with rotated session tokens",
    errorCodes: "401 INVALID_REFRESH_TOKEN · 429 RATE_LIMITED",
  },
  {
    id: "auth-logout",
    method: "POST",
    path: "/api/v1/auth/logout",
    service: "Auth (/api/v1)",
    status: "Implemented",
    auth: "Bearer JWT",
    requestSummary: "Authorization: Bearer <access_token>",
    responseSummary: "ApiEnvelope<{ logged_out: true }>",
    errorCodes: "401 AUTHENTICATION_REQUIRED · 401 INVALID_TOKEN",
  },
  {
    id: "auth-session",
    method: "GET",
    path: "/api/v1/auth/session",
    service: "Auth (/api/v1)",
    status: "Implemented",
    auth: "Bearer JWT",
    requestSummary: "Authorization: Bearer <access_token>",
    responseSummary: "ApiEnvelope<{ valid: true, user, auth_provider: 'supabase' }>",
    errorCodes: "401 TOKEN_EXPIRED · 401 INVALID_TOKEN · 403 USER_INACTIVE",
  },
  {
    id: "projects-list",
    method: "GET",
    path: "/api/v1/projects",
    service: "Projects (/api/v1)",
    status: "Implemented",
    auth: "Bearer JWT",
    requestSummary: "Authorization: Bearer <access_token>",
    responseSummary: "ApiEnvelope<ProjectResponse[]> filtered strictly to caller-accessible projects",
    errorCodes: "401 AUTHENTICATION_REQUIRED · 429 RATE_LIMITED",
  },
  {
    id: "projects-create",
    method: "POST",
    path: "/api/v1/projects",
    service: "Projects (/api/v1)",
    status: "Implemented",
    auth: "Bearer JWT",
    requestSummary: "{ title, slug, description?, visibility, data_classification, workspace_id? }",
    responseSummary: "201 Created · ApiEnvelope<ProjectResponse> owned by authenticated caller",
    errorCodes: "401 · 403 WORKSPACE_ACCESS_DENIED · 409 PROJECT_SLUG_CONFLICT · 422",
  },
  {
    id: "projects-get",
    method: "GET",
    path: "/api/v1/projects/{project_id}",
    service: "Projects (/api/v1)",
    status: "Implemented",
    auth: "Bearer JWT",
    requestSummary: "UUID project_id + Authorization: Bearer <access_token>",
    responseSummary: "ApiEnvelope<ProjectResponse> after authorize_project_read()",
    errorCodes: "401 · 403 PROJECT_ACCESS_DENIED · 404 PROJECT_NOT_FOUND",
  },
  {
    id: "projects-patch",
    method: "PATCH",
    path: "/api/v1/projects/{project_id}",
    service: "Projects (/api/v1)",
    status: "Implemented",
    auth: "Bearer JWT",
    requestSummary: "{ title?, description?, visibility?, data_classification?, status? }",
    responseSummary: "ApiEnvelope<ProjectResponse> after authorize_project_owner()",
    errorCodes: "401 · 403 PROJECT_OWNERSHIP_REQUIRED · 404 PROJECT_NOT_FOUND",
  },
  {
    id: "projects-delete",
    method: "DELETE",
    path: "/api/v1/projects/{project_id}",
    service: "Projects (/api/v1)",
    status: "Implemented",
    auth: "Bearer JWT",
    requestSummary: "UUID project_id + Authorization: Bearer <access_token>",
    responseSummary: "ApiEnvelope<{ deleted_project_id }>",
    errorCodes: "401 · 403 PROJECT_OWNERSHIP_REQUIRED · 404 PROJECT_NOT_FOUND",
  },
  {
    id: "api-health",
    method: "GET",
    path: "/api/v1/health",
    service: "Health (/api/v1)",
    status: "Implemented",
    auth: "Public",
    requestSummary: "Optional X-Request-ID header.",
    responseSummary: "ApiEnvelope<{ status, service, environment, version, db, pgvector }>",
    errorCodes: "503 DB_UNAVAILABLE",
  },
  {
    id: "api-health-ready",
    method: "GET",
    path: "/api/v1/health/ready",
    service: "Health (/api/v1)",
    status: "Implemented",
    auth: "Public",
    requestSummary: "Verifies SQL connectivity and pgvector extension presence.",
    responseSummary: "ApiEnvelope<{ status: 'ready', db: 'ok', pgvector: 'ok', version }>",
    errorCodes: "503 DB_UNAVAILABLE · 503 PGVECTOR_UNAVAILABLE",
  },
  {
    id: "web-health",
    method: "GET",
    path: "/api/health",
    service: "Frontend (Next.js)",
    status: "Implemented",
    auth: "Public",
    requestSummary: "Next.js Route Handler probed by Docker and Playwright.",
    responseSummary: "{ status: 'ok', service: 'labgenius-frontend', environment, version }",
    errorCodes: "None",
  },
];

export const REPO_ARTIFACTS: RepoArtifact[] = [
  { path: "backend/app/models/research.py", layer: "Backend Models & DB", role: "Users, research_projects, research_questions, hypotheses, hypothesis_versions, research_reports, background_jobs" },
  { path: "backend/app/models/literature.py", layer: "Backend Models & DB", role: "Papers, project_papers, document_jobs, document_chunks (Vector(384)+HNSW+FTS), extracted_findings, evidence_references" },
  { path: "backend/app/models/chemistry.py", layer: "Backend Models & DB", role: "Chemicals, datasets, dataset_versions, reactions, reaction_components, experiments, results, models, BO runs" },
  { path: "backend/alembic/versions/0002_module_03_database_auth_security.py", layer: "Backend Models & DB", role: "Alembic migration creating all 23 entities, pgvector HNSW index, and RLS policies" },
  { path: "backend/app/services/supabase_auth.py", layer: "Auth & Security", role: "Supabase GoTrue REST client using SUPABASE_ANON_KEY strictly" },
  { path: "backend/app/core/security.py", layer: "Auth & Security", role: "JWT verification, user mapping, RLS actor binding, and project ownership/read guards" },
  { path: "backend/app/core/rate_limit.py", layer: "Auth & Security", role: "In-memory sliding-window rate limiter protecting auth and project routes" },
  { path: "backend/app/core/upload_security.py", layer: "Auth & Security", role: "50 MB cap, traversal sanitization, MIME & %PDF- magic checks, SHA-256, path confinement" },
  { path: "backend/app/core/audit.py", layer: "Auth & Security", role: "Structured security audit logger with credential redaction" },
  { path: "backend/app/api/v1/auth.py", layer: "Auth & Security", role: "Register, login, refresh, logout, and session validation endpoints" },
  { path: "backend/app/api/v1/projects.py", layer: "Auth & Security", role: "Project CRUD endpoints enforcing server-side ownership and isolation" },
  { path: "frontend/src/lib/api-client.ts", layer: "Frontend", role: "Typed /api/v1 client for health, Supabase Auth, and research projects" },
  { path: "frontend/src/components/AuthProjectPanel.tsx", layer: "Frontend", role: "In-memory Bearer session and private project access UI" },
  { path: "backend/tests/test_auth_and_security.py", layer: "CI & Docs", role: "Pytest suite testing registration, login, invalid tokens, cross-user 403s, and pgvector readiness" },
  { path: "backend/tests/test_security_foundations_unit.py", layer: "CI & Docs", role: "Runnable unit tests for rate limiting, PDF upload security, and audit logging" },
  { path: "backend/tests/test_rls_and_migration_unit.py", layer: "CI & Docs", role: "Structural verification of all 23 migration tables, HNSW index, and RLS policies" },
  { path: "docs/module-03-database-auth-security.md", layer: "CI & Docs", role: "Module 03 schema, auth, RLS, and security configuration guide" },
];

export const SETUP_ITEMS: SetupItem[] = [
  {
    id: "sandbox-tests",
    title: "Run sandbox-compatible pure-Python security & migration unit tests",
    detail: "Verifies structured logging redaction, rate limiter sliding windows, upload security checks, and all 23 tables/HNSW/RLS in migration 0002.",
    command: "python3 -m unittest discover -s backend/tests -p 'test_*_unit.py' -v",
  },
  {
    id: "backend-full-tests",
    title: "Run full Python 3.12 backend checks (FastAPI, SQLAlchemy, Alembic, Pytest)",
    detail: "Tests Supabase Auth flows, invalid/expired JWT handling, cross-user project isolation, pgvector health checks, and offline migration SQL.",
    command: "cd backend && pip install -e '.[dev]' && ruff check app tests alembic && mypy app && pytest -v && alembic upgrade head --sql > /dev/null",
  },
  {
    id: "compose-migrate",
    title: "Apply migrations 0001 + 0002 against PostgreSQL pgvector",
    detail: "Docker Compose boots pgvector:pg16, runs alembic upgrade head (both revisions), and starts FastAPI + Next.js.",
    command: "cp infrastructure/.env.example infrastructure/.env && docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml up --build",
  },
];

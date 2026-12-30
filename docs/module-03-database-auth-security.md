# Module 03 — Database, Authentication & Security

**Status:** Implemented (awaiting live Supabase/PostgreSQL runtime verification)  
**Migration Revision:** `0002_module_03_database` (chains onto `0001_module_02_foundation`)

## 1. Approved Database Schema (23 Entities + pgvector)

All 23 approved entities are defined in `backend/app/models/` (`research.py`, `literature.py`, `chemistry.py`, `enums.py`) and provisioned via `backend/alembic/versions/0002_module_03_database_auth_security.py`:

- **Users & Research Governance:** `users`, `research_projects`, `research_questions`, `hypotheses`, `hypothesis_versions`, `research_reports`, `background_jobs`
- **Literature & Vector Retrieval:** `papers`, `project_papers`, `document_jobs`, `document_chunks` (`embedding vector(384)`, cosine HNSW index `ix_document_chunks_embedding_hnsw` with `m=16, ef_construction=64`, English FTS GIN index `ix_document_chunks_content_fts`), `extracted_findings`, `evidence_references`
- **Chemistry, Experiments & Optimization:** `chemicals`, `datasets`, `dataset_versions`, `reactions`, `reaction_components`, `experiments`, `experiment_results`, `model_versions`, `optimization_runs`, `recommendations`

### Vector Extension & Health Readiness

- `0002_module_03_database` executes `CREATE EXTENSION IF NOT EXISTS pgcrypto;` and `CREATE EXTENSION IF NOT EXISTS vector;`.
- `GET /api/v1/health` and `GET /api/v1/health/ready` verify `SELECT extname FROM pg_extension WHERE extname = 'vector' LIMIT 1`, returning `503 PGVECTOR_UNAVAILABLE` on readiness if `pgvector` is absent.

## 2. Supabase Authentication & Identity Mapping

- Implemented via `backend/app/services/supabase_auth.py` (`HttpxSupabaseAuthClient` calling Supabase GoTrue `/auth/v1/*` strictly with `SUPABASE_ANON_KEY`, never `SUPABASE_SERVICE_ROLE_KEY`).
- Routes mounted under `/api/v1/auth`:
  - `POST /api/v1/auth/register` — registers user in Supabase Auth and maps row into `public.users`.
  - `POST /api/v1/auth/login` — authenticates password grant and updates `users.last_login_at`.
  - `POST /api/v1/auth/refresh` — exchanges refresh token.
  - `POST /api/v1/auth/logout` — revokes caller session using their Bearer token.
  - `GET /api/v1/auth/session` — validates JWT signature/audience/issuer/expiry (`RS256`/`ES256` JWKS or `HS256`), verifies active `users.is_active`, and returns caller profile.
- Frontend tokens are kept strictly in React memory (`AuthProjectPanel.tsx`), never `localStorage`/`sessionStorage`.

## 3. Server-Side Authorization & Row Level Security (RLS)

- `get_current_active_user` binds transaction-scoped PostgreSQL RLS actor context (`SELECT set_config('request.jwt.claim.sub', :uid, true)`).
- Every one of the 23 tables enables `ALTER TABLE ... ENABLE ROW LEVEL SECURITY`.
- Non-recursive `SECURITY DEFINER` helpers (`public.is_project_owner`, `public.can_access_project`, `public.can_write_project`) enforce project ownership and workspace-scoped permissions on both PostgreSQL RLS and FastAPI dependencies (`authorize_project_read`, `authorize_project_owner`) exposed via `/api/v1/projects`.

## 4. Security Controls & New Environment Variables

- **Input Validation:** Strict Pydantic v2 validation for emails, password strength (`>=10` chars with letter + digit), URL-safe slugs, and UUID identifiers.
- **Upload Security (`backend/app/core/upload_security.py`):** Max 50 MB size limit (`MAX_UPLOAD_SIZE_BYTES`), filename traversal sanitization, MIME allowlist (`application/pdf`), `%PDF-` magic-byte check, SHA-256 checksum, and `Path.resolve()` storage confinement.
- **Rate Limiting (`backend/app/core/rate_limit.py`):** Sliding-window per-IP rate limiting (`RATE_LIMIT_AUTH_PER_MIN=10`, `RATE_LIMIT_API_PER_MIN=60`) emitting `429 RATE_LIMITED` without Redis.
- **Audit Logging (`backend/app/core/audit.py`):** Records auth successes/denials, project access denials, rate-limit triggers, and project mutations with sensitive values scrubbed.
- **New Backend Env Vars:** `SUPABASE_ANON_KEY`, `AUTH_HTTP_TIMEOUT_S`, `MAX_UPLOAD_SIZE_BYTES`, `RATE_LIMIT_AUTH_PER_MIN`, `RATE_LIMIT_API_PER_MIN`. **Never configure `SUPABASE_SERVICE_ROLE_KEY`.**

# Module 02 — Repository & Application Foundation

**Status:** Implemented (local sandbox ran Python syntax compile, stdlib logging/redaction unit tests, secret checks, and root console build; full FastAPI `pytest`/`ruff`/`mypy`, Next.js `lint`/`typecheck`/`vitest`/`playwright`, and `docker compose` await Python 3.12 + Docker runtime)  
**Architecture Reference:** ADR-001 (Module 01 Architecture & Feasibility Audit)

## Directory Structure

```text
.
├── frontend/                   # Independent Next.js 15 App Router UI (Vercel Hobby target)
│   ├── src/
│   │   ├── app/
│   │   │   ├── api/health/route.ts
│   │   │   ├── globals.css
│   │   │   ├── layout.tsx
│   │   │   └── page.tsx
│   │   ├── components/HealthProbeCard.tsx
│   │   └── lib/
│   │       ├── api-client.ts
│   │       └── env.ts
│   ├── tests/
│   │   ├── unit/api-client.test.ts
│   │   └── e2e/foundation.spec.ts
│   ├── Dockerfile
│   ├── eslint.config.mjs
│   ├── next.config.ts
│   ├── playwright.config.ts
│   ├── vitest.config.ts
│   └── .env.example
├── backend/                    # Independent FastAPI service (Railway Free target)
│   ├── app/
│   │   ├── api/v1/
│   │   │   ├── health.py
│   │   │   └── router.py
│   │   ├── core/
│   │   │   ├── config.py
│   │   │   ├── errors.py
│   │   │   ├── logging.py
│   │   │   └── security.py
│   │   ├── db/
│   │   │   ├── base.py
│   │   │   └── session.py
│   │   ├── models/foundation.py
│   │   ├── schemas/common.py
│   │   └── main.py
│   ├── alembic/
│   │   ├── env.py
│   │   └── versions/0001_module_02_foundation.py
│   ├── tests/
│   │   ├── conftest.py
│   │   ├── test_api_foundation.py
│   │   └── test_logging_unit.py
│   ├── Dockerfile
│   ├── alembic.ini
│   ├── pyproject.toml
│   └── .env.example
├── infrastructure/             # Local Docker Compose (PostgreSQL + pgvector) & deploy docs
├── scripts/                    # Verification utilities (verify-local.sh)
├── docs/                       # Module documentation
└── .github/workflows/ci.yml    # GitHub Actions CI pipeline
```

## Implemented Foundation Capabilities

1. **Centralized Backend Settings (`backend/app/core/config.py`)**:
   - Supports `development`, `staging`, `production`, and `test` environments.
   - Rejects wildcard `*` in `CORS_ALLOWED_ORIGINS` and enforces `https://` without `localhost` when `APP_ENV=production`.
   - Validates `DB_HARD_BLOCK_MB > DB_WARN_THRESHOLD_MB` to guard Supabase Free Tier's 500 MB database limit.
   - Disables `/api/v1/docs`, `/api/v1/redoc`, and `/api/v1/openapi.json` automatically in `production`.

2. **Structured Logging (`backend/app/core/logging.py`)**:
   - Supports `json` and `text` formatters.
   - Propagates `X-Request-ID` via `contextvars` across every log record and response header.
   - Redacts `Bearer` tokens, PostgreSQL URI passwords, and inline `api_key` / `secret` / `password` / `token` values before emission.

3. **Versioned API & Centralized Exception Handling (`/api/v1`)**:
   - Registered endpoints:
     - `GET /api/v1/health` — aggregate API + PostgreSQL status (`503 DB_UNAVAILABLE` on DB failure)
     - `GET /api/v1/health/live` — process liveness probe
     - `GET /api/v1/health/ready` — database readiness probe
   - Centralized RFC-7807 style `{ "error": { "code", "message", "details", "request_id" } }` responses for `AppError`, `HTTPException`, `RequestValidationError` (`422 VALIDATION_ERROR`), and unhandled `500 INTERNAL_ERROR` (without stack-trace leakage).

4. **Database Foundation & RLS (`backend/alembic/versions/0001_module_02_foundation.py`)**:
   - Dual IPv4 connection strings: runtime `DATABASE_URL` (Supabase Transaction Pooler `:6543` with `prepare_threshold=None`) and `DIRECT_MIGRATION_DATABASE_URL` (Supabase Session Pooler `:5432` with `NullPool`).
   - Foundation tables: `workspaces`, `workspace_members`, `jobs` (database-backed resumable queue with partial claimable index), and `ai_runs` (LLM audit ledger).
   - Enables Row-Level Security on all foundation tables with `public.current_actor_uid()` and non-recursive `SECURITY DEFINER public.is_workspace_owner(uuid)`.

5. **Independent Next.js Frontend (`frontend/`)**:
   - Next.js 15 App Router, React 19, TypeScript, Tailwind CSS v4, ESLint, Vitest, and Playwright.
   - Exposes `GET /api/health` and a typed `/api/v1` client (`frontend/src/lib/api-client.ts`) with `ApiClientError`.

## Environment Variables

See `backend/.env.example`, `frontend/.env.example`, and `infrastructure/.env.example` for complete variable templates. No real credentials are committed.

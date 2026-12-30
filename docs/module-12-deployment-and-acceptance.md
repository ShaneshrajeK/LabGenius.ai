# LABGENIUS Module 12 — Deployment, Testing & Acceptance Guide

## 1. Repository Structure

```text
.
├── .github/workflows/ci.yml              # CI: ruff, mypy, pytest, vitest, eslint, next build, playwright, secret scan
├── README.md                             # Top-level architecture & local quickstart
├── backend/
│   ├── alembic/versions/                 # 0001_module_02 -> 0010_module_11 schema + HNSW pgvector + RLS migrations
│   ├── app/
│   │   ├── api/v1/                       # auth, projects, literature, documents, retrieval, chemistry, hypotheses, datasets, modeling, workflows, health
│   │   ├── core/                         # config, logging, rate_limit, errors, schema/unit/pdf/retrieval utilities
│   │   ├── db/                           # async SQLAlchemy engine, PgBouncer prepare_threshold=None, pgvector checks
│   │   ├── models/                       # All 23 approved PostgreSQL entities
│   │   ├── schemas/                      # Strict Pydantic v2 contracts & RFC-7807 error envelopes
│   │   └── services/                     # OpenAlex, Crossref, PyMuPDF, Gemini, BGE-small, RDKit, Scikit-learn BO, LangGraph
│   ├── tests/                            # Unit, FastAPI/HTTPX integration, RLS hygiene & 13-step E2E acceptance tests
│   ├── Dockerfile                        # Multi-stage Python 3.12 slim image
│   ├── railway.toml                      # Railway Dockerfile builder + /api/v1/health/live check
│   ├── start.sh                          # Bounded-worker entrypoint + optional boot migration
│   └── .env.example                      # Server-side backend env template (no secrets)
├── frontend/
│   ├── src/app/                          # Next.js 15 App Router entry, layout, /api/health
│   ├── src/components/                   # All 11 LABGENIUS screens + SSR-safe PlotlyChart wrapper
│   ├── src/lib/                          # Public env loader, typed /api/v1 client, Pydantic-parity schema validators
│   ├── tests/                            # Vitest unit tests + Playwright browser E2E specs
│   ├── vercel.json                       # Vercel Next.js config & strict security headers
│   └── .env.example                      # Browser-safe NEXT_PUBLIC_* env template (no secrets)
├── infrastructure/
│   ├── docker-compose.yml                # pgvector/pgvector:pg16 + Alembic migrate + backend + frontend
│   └── supabase/storage_and_rls.sql      # Private Storage buckets & auth.uid() owner-only RLS policies
├── docs/
│   └── module-12-deployment-and-acceptance.md
└── scripts/
    └── verify-local.sh                   # Secret leak check + Python py_compile/unittest + optional pytest/npm checks
```

---

## 2. Environment Configuration Guide

### 2.1 Backend (`backend/.env` / Railway Variables)

Never commit `.env` or set `SUPABASE_SERVICE_ROLE_KEY` in runtime configs.

| Variable | Target | Notes |
| --- | --- | --- |
| `APP_ENV` | `production` | Disables Swagger/ReDoc docs and enforces `https://` CORS origins |
| `DATABASE_URL` | `postgresql+psycopg://postgres.<REF>:<PW>@aws-0-<REGION>.pooler.supabase.com:6543/postgres` | Supabase Transaction Pooler (IPv4 port `6543`) for PgBouncer-safe runtime |
| `DIRECT_MIGRATION_DATABASE_URL` | `postgresql+psycopg://postgres.<REF>:<PW>@aws-0-<REGION>.pooler.supabase.com:5432/postgres` | Supabase Session Pooler (IPv4 port `5432`) for `alembic upgrade head` |
| `DB_POOL_SIZE` / `DB_MAX_OVERFLOW` | `5` / `5` | Bounded connection pool suitable for Supabase Nano compute |
| `SUPABASE_URL` | `https://<PROJECT_REF>.supabase.co` | Auth issuer & Storage REST endpoint |
| `SUPABASE_ANON_KEY` | Supabase publishable anon key | Used for server-proxied GoTrue sign-up/login |
| `SUPABASE_JWT_JWKS_URL` | `https://<PROJECT_REF>.supabase.co/auth/v1/.well-known/jwks.json` | Asymmetric JWT signature verification |
| `CORS_ALLOWED_ORIGINS` | `https://your-app.vercel.app` | Comma-separated exact HTTPS origins (`*` rejected) |
| `GEMINI_API_KEY` | Google AI Studio / Gemini key | **Server-only** (`gemini-helium`); never prefixed `NEXT_PUBLIC_` |
| `LITERATURE_CONTACT_EMAIL` | Contact email | Enables OpenAlex / Crossref polite rate-limit pool |
| `MAX_UPLOAD_SIZE_BYTES` | `52428800` | Matches Supabase Free 50 MB single-file upload cap |
| `WEB_CONCURRENCY` | `1` | Single Uvicorn worker to stay within low-memory container limits |

### 2.2 Frontend (`frontend/.env.local` / Vercel Variables)

| Variable | Target | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_ENV` | `production` | UI diagnostics environment indicator |
| `NEXT_PUBLIC_API_BASE_URL` | `https://your-backend.up.railway.app` | Public Railway FastAPI origin (no trailing slash) |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<PROJECT_REF>.supabase.co` | Displayed cleanly on Settings diagnostics |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase public anon key | Public key only — **never** put `GEMINI_API_KEY` or DB passwords here |

---

## 3. Supabase Database Migrations & Storage RLS Setup

1. Enable `vector` (`pgvector`) in Supabase SQL Editor if not already enabled (`CREATE EXTENSION IF NOT EXISTS vector;`).
2. Run migrations from your CI/local shell (or temporarily set `RUN_MIGRATIONS_ON_BOOT=true` for initial deploy, then revert to `false`) using the IPv4 Session Pooler (`:5432`):
   ```bash
   cd backend
   alembic upgrade head
   ```
   > **Why Session Pooler (`:5432`)?** Supabase's direct hostname (`db.<ref>.supabase.co`) is IPv6-only unless paid IPv4 add-on is purchased, which fails on IPv4-only Railway containers.
3. Execute `infrastructure/supabase/storage_and_rls.sql` in the Supabase SQL Editor to provision private buckets (`labgenius-papers` 50 MB PDF limit and `labgenius-datasets` 10 MB CSV limit) with owner-scoped `(storage.foldername(name))[1] = auth.uid()::text` RLS policies.

---

## 4. Cloud Deployment Guide (Vercel + Railway + Supabase)

1. **Supabase**: Provision project, configure Auth redirect URLs to your Vercel domain, run `alembic upgrade head`, and apply `infrastructure/supabase/storage_and_rls.sql`.
2. **Railway (Backend)**:
   - Connect GitHub repo with root directory `/backend`.
   - Railway reads `backend/railway.toml` -> builds `backend/Dockerfile` -> starts `sh start.sh` on `${PORT}` -> monitors `/api/v1/health/live`.
   - Set backend environment variables (`APP_ENV=production`, `DATABASE_URL`, `DIRECT_MIGRATION_DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `CORS_ALLOWED_ORIGINS`, `GEMINI_API_KEY`, `LITERATURE_CONTACT_EMAIL`).
   - Verify health via `GET https://<railway-host>/api/v1/health/ready` (`{"data":{"status":"ready","db":"ok","pgvector":"ok"}}`).
3. **Vercel (Frontend)**:
   - Import repo in Vercel with **Root Directory** = `frontend`.
   - Vercel reads `frontend/vercel.json` (Next.js build + strict `nosniff`, `Referrer-Policy`, `X-Frame-Options: DENY`, `Permissions-Policy` headers).
   - Configure `NEXT_PUBLIC_APP_ENV`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
   - Confirm `GET https://<vercel-host>/api/health` returns `200 OK` and open the app to test `Check /api/v1/health`.

---

## 5. Verified Free-Tier & Infrastructure Limitations (Honest Operational Reality)

Do not assume unconditional zero-cost, always-on production capacity across providers:

1. **Railway Free / Trial Limits**:
   - New accounts receive a one-time **30-day $5 trial**, after which accounts drop to the **Free Plan** ($5/month credit, 1 project, max 3 services, **0.5 GB / 505 MB RAM & 1 vCPU per service**, 0.5 GB volume, 3-day logs).
   - Free-plan containers **sleep after 5–10 minutes of outbound inactivity**, causing cold-start delays on first API requests.
   - **Memory caveat**: Loading PyTorch + `sentence-transformers` (`BAAI/bge-small-en-v1.5`) + RDKit + Scikit-learn in one Python worker easily exceeds 505 MB RAM at peak model load. Production BGE-small semantic indexing requires upgrading Railway to **Hobby ($5/mo usage)** or **Pro** RAM, or moving embedding inference behind a replaceable provider endpoint (`EMBEDDING_PROVIDER`).
2. **Supabase Free Tier**:
   - **500 MB database limit**, Nano (~500 MB) RAM, 1 GB Storage (50 MB max single file), 5 GB egress, max 2 active projects.
   - Free databases **automatically pause after 7 consecutive days of zero requests** (requires manual unpause in Supabase Dashboard).
   - No automated daily backups or Point-in-Time Recovery (PITR) on Free tier.
3. **Vercel Hobby Tier**:
   - Strictly restricted to **personal / non-commercial use**. Commercial or team scientific deployments require **Vercel Pro**.
4. **Google Gemini API Free Tier**:
   - Enforces strict project-wide RPM, TPM, and RPD rate limits resetting midnight PT (`429 RESOURCE_EXHAUSTED` under burst document extraction). Free-tier API usage may be logged/used per Google's free-tier terms unless upgraded to paid Cloud Billing Tier 1+.
5. **OpenAlex & Crossref APIs**:
   - Polite pool access benefits from `LITERATURE_CONTACT_EMAIL`; open-access metadata does not imply every linked PDF is legally redistributable or downloadable automatically.

---

## 6. Known Scientific & Engineering Limitations

1. **RDKit Boundaries**: RDKit computes canonical SMILES, InChIKey, MW, LogP, TPSA, HBD/HBA, and rotatable bonds only. It does **not** validate reaction feasibility, mechanism correctness, kinetics, or chemical safety hazards.
2. **PDF Parsing**: PyMuPDF (`fitz`) parses native digital text layers only; scanned image-only PDFs without embedded text return `OCR_UNSUPPORTED` rather than attempting OCR in this release.
3. **Bayesian Optimization Scope**: Gaussian Process + EI/UCB surrogate optimization learns strictly over the uploaded dataset columns and configured project constraints. Small sample sizes produce wide uncertainty intervals (`±1σ`) that must be verified via wet-lab experimentation.
4. **Browser Token Storage**: JWT Bearer tokens are stored strictly in React memory (`AuthProjectPanel.tsx`) rather than `localStorage` for XSS defense; page reloads require re-authentication until Supabase cookie/SSR auth middleware is enabled if desired.

---

## 7. Testing Report

### Executed Locally Inside Sandbox
| Check | Scope Covered | Status |
| --- | --- | --- |
| Secret-leak & `.env` scan (`scripts/verify-local.sh`) | Blocks `NEXT_PUBLIC_*` secret keys and tracked `.env` files | Executed & Verified |
| Python syntax compilation (`python3 -m py_compile`) | Every `.py` file across `backend/app`, `alembic`, and `backend/tests` | Executed & Verified |
| Stdlib unit tests (`python3 -m unittest`) | Schema validation, security/RLS hygiene, PDF utils, literature normalization, retrieval math, chemical validation, dataset validation, BO math, workflow checkpoints, and deployment manifest validation (`test_deployment_config_unit.py`) | Executed & Verified |
| Preview build & typecheck (`npm run build`, `tsc --noEmit`) | Root live preview SPA + Express preview server | Executed & Verified |

### CI-Configured Checks Requiring Full Python/Node Dev Environment
Inside the constrained sandbox without installed `pytest`, `ruff`, `mypy`, `frontend/node_modules`, or live cloud credentials:
- `backend/tests/test_module12_e2e_acceptance.py` and existing Pytest modules (`ruff`, `mypy`, `pytest -v`, `alembic upgrade head --sql`) are ready to execute via `.github/workflows/ci.yml` (`backend-check`) or `pip install -e ".[dev]"`.
- `frontend/tests/unit/*.test.ts` and `frontend/tests/e2e/*.spec.ts` (including `module12-e2e.spec.ts` with Chromium Playwright) are ready to execute via `.github/workflows/ci.yml` (`frontend-check`) or `cd frontend && npm install && npm run test && npm run build && npx playwright test`.
- Live remote smoke tests against deployed Vercel + Railway + Supabase URLs must be executed after provisioning cloud credentials.

---

## 8. Final 13-Step Acceptance Checklist

| Step | Capability | Backend Verification | Frontend Screen & Test |
| --- | --- | --- | --- |
| 1 | Register & log in | `/api/v1/auth/register`, `/login`, `test_module12_e2e_acceptance.py` | Screen 2 (`Authentication`), `module12-e2e.spec.ts` |
| 2 | Create project & define schema | `/api/v1/projects`, `/schema`, `/questions` | Screen 3 (`Workspace`) & Screen 7 (`Designer`) |
| 3 | Search literature & link paper | `/api/v1/literature/search`, `/papers` | Screen 4 (`Literature Explorer`) |
| 4 | Upload PDF & extract findings | `/documents/upload`, `/findings` | Screen 4 (`DocumentExtractionWorkbench`) |
| 5 | Verify findings & query pgvector evidence | `/findings/{id}/verify`, `/retrieval/index`, `/search` | Screen 4 & Screen 5 (`Evidence Explorer`) |
| 6 | Generate & approve hypothesis | `/chemistry/analyze`, `/hypotheses/generate`, `/review` | Screen 6 (`Hypothesis Lab`) |
| 7 | Upload experimental CSV (synthetic test fixture) | `/datasets/upload`, `/validate`, `/versions` | Screen 8 (`Experiment Analysis`) + Plotly |
| 8 | Train Dummy, Random Forest & GP models | `/models/train` | Screen 9 (`Optimization Recommendations`) |
| 9 | Run constrained Bayesian Optimization | `/optimization/runs` | Screen 9 + Plotly Predicted vs Actual & Residuals |
| 10 | Verify BO vs Random Search benchmark | `/optimization/runs/{id}/benchmark` | Screen 9 + Plotly Trajectory Envelope |
| 11 | Enter wet-lab observation & outcome | `/experiments`, `/results`, `/recommendations/{id}/review` | Screen 8 & Screen 9 |
| 12 | Repeat optimization cycle | `/optimization/runs` (cycle 2) / `/workflows/start` | Screen 7 & Screen 9 |
| 13 | Generate & export research report | `/reports/generate`, `/export?format=markdown\|json` | Screen 10 (`Research Reports`) |

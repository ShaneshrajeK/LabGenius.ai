# LABGENIUS

Evidence-grounded scientific research, literature intelligence, predictive modeling, Bayesian experimental optimization, and reproducible research report platform.

## Repository Layout

- `frontend/` — Standalone Next.js 15 + React 19 + TypeScript + Tailwind CSS v4 + Plotly web application covering all 11 screens (Vercel target via `frontend/vercel.json`)
- `backend/` — Standalone Python 3.12 + FastAPI + SQLAlchemy 2 + Alembic + RDKit + Scikit-learn + LangGraph service (Railway target via `backend/railway.toml` and `backend/start.sh`)
- `infrastructure/` — Local Docker Compose (`pgvector/pgvector:pg16`, Alembic migrations, backend, frontend) and Supabase Storage/RLS SQL (`infrastructure/supabase/storage_and_rls.sql`)
- `docs/` — Complete system architecture & cloud rollout guides (`docs/module-12-deployment-and-acceptance.md`)
- `scripts/` — Local verification helper (`scripts/verify-local.sh`)
- `.github/workflows/ci.yml` — Automated Ruff, Mypy, Pytest, Alembic SQL check, ESLint, TypeScript, Vitest, Next.js build, Playwright E2E, Docker Compose validation, and secret-leak scan

## 11 Integrated Frontend Screens

1. **Dashboard** — Project KPIs, live readiness status, and Plotly surrogate/optimization summaries
2. **Authentication** — Supabase Auth login, registration, session verification, and logout (strictly in-memory JWT)
3. **Research Project Workspace** — Project creation, archiving, objectives, research questions, and audit history
4. **Literature Explorer** — OpenAlex + Crossref search, DOI normalization, PDF upload, PyMuPDF + Gemini extraction, and verification
5. **Evidence Explorer** — `BAAI/bge-small-en-v1.5` + pgvector semantic search, metadata filters, and IR benchmark
6. **Hypothesis Lab** — RDKit SMILES/InChIKey inspection + Gemini grounded hypotheses with immutable approvals
7. **Experiment Designer** — Configurable numerical/categorical schema & constraints + 15-node LangGraph workflow & human approval gates
8. **Experiment Analysis** — CSV upload, column mapping, unit normalization, outlier/missing controls, provenance separation, and Plotly trends
9. **Optimization Recommendations** — Dummy/RandomForest/GP training, constrained Bayesian optimization, BO vs Random Search benchmark, and Plotly diagnostics
10. **Research Reports** — 11-section epistemic-separated audit reports with SHA-256 verification and Markdown/JSON export
11. **Settings** — Public runtime config diagnostics, backend readiness probe, workflow poll interval, and verified cloud limits

## Quick Start (Docker Compose)

```bash
cp infrastructure/.env.example infrastructure/.env
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml up --build
```

- Frontend: `http://localhost:3000` (`GET /api/health`)
- Backend OpenAPI Docs: `http://localhost:8000/api/v1/docs`
- Backend Health: `http://localhost:8000/api/v1/health`

## Independent Local Development & Testing

### Backend
```bash
cd backend
cp .env.example .env
pip install -e ".[dev]"
alembic upgrade head
ruff check app tests alembic
mypy app
pytest -v
uvicorn app.main:app --reload --port 8000
```

### Frontend
```bash
cd frontend
cp .env.example .env.local
npm install
npm run lint
npm run typecheck
npm run test
npm run build
npx playwright test
```

## Cloud Deployment & Operational Limits

See [`docs/module-12-deployment-and-acceptance.md`](docs/module-12-deployment-and-acceptance.md) for Vercel, Railway, and Supabase deployment steps, Storage RLS setup, verified free-tier limits (Railway 0.5 GB RAM/sleep, Supabase 500 MB DB/7-day pause, Vercel Hobby non-commercial rule, Gemini RPD caps), and the 13-step acceptance checklist.

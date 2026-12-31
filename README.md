# 🧬 LABGENIUS AI

**LabGenius.ai** is an evidence-grounded **scientific research, literature intelligence, predictive modeling, and Bayesian experimental optimization platform** built for reproducible R&D workflows.  
It combines **Next.js 15 + Plotly**, **FastAPI + SQLAlchemy 2 + LangGraph**, **RDKit + Scikit-learn**, **PostgreSQL (`pgvector`)**, and **Gemini** extraction to take researchers from literature discovery to validated, SHA-256-verified research reports.  
The platform enforces **epistemic provenance separation**, **human-in-the-loop approval gates**, and **in-memory JWT authentication** via Supabase.

Test it Yourself: [LabGenius.ai](https://labgenius-ai.ai.studio)

---

## 🧠 System Architecture

```text
               ┌──────────────────────────────────────┐
               │   Next.js 15 + React 19 + Plotly UI  │
               │  • 11 Integrated Research Screens    │
               │  • Supabase Auth (In-Memory JWT)     │
               │  • Interactive Surrogate Diagnostics │
               └──────────────────┬───────────────────┘
                                  │
                                  │ HTTPS / REST API
                                  ▼
               ┌──────────────────────────────────────┐
               │   FastAPI + Python 3.12 Backend      │
               │  • 15-Node LangGraph Workflow Engine │
               │  • RDKit SMILES/InChIKey Inspection  │
               │  • Scikit-learn & Bayesian Opt (BO)  │
               └──────────┬────────────────┬──────────┘
                          │                │
         SQLAlchemy 2 /   │                │  Literature & LLM
            Alembic       │                │     Pipelines
                          ▼                ▼
       ┌────────────────────────┐    ┌────────────────────────┐
       │ PostgreSQL + pgvector  │    │  External Intelligence │
       │ • BGE-Small Embeddings │    │ • OpenAlex & Crossref  │
       │ • Supabase Storage/RLS │    │ • PyMuPDF + Gemini     │
       │ • Immutable Approvals  │    │ • SHA-256 Report Audit │
       └────────────────────────┘    └────────────────────────┘
```

---

## 🖼️ Project Screenshots

|               Research Dashboard & Plotly               |             Hypothesis & Experiment Designer            |
| :-----------------------------------------------------: | :-----------------------------------------------------: |
| ![LabGenius Dashboard](media/dashboard.png) | ![Experiment Designer](media/lab_designer.png) |

---



## 🖥️ 11 Integrated Frontend Screens

1. **Dashboard** — Project KPIs, live readiness status, and Plotly surrogate/optimization summaries.
2. **Authentication** — Supabase Auth login, registration, session verification, and logout (strictly in-memory JWT).
3. **Research Project Workspace** — Project creation, archiving, objectives, research questions, and audit history.
4. **Literature Explorer** — OpenAlex + Crossref search, DOI normalization, PDF upload, PyMuPDF + Gemini extraction, and verification.
5. **Evidence Explorer** — `BAAI/bge-small-en-v1.5` + `pgvector` semantic search, metadata filters, and IR benchmark.
6. **Hypothesis Lab** — RDKit SMILES/InChIKey inspection + Gemini grounded hypotheses with immutable approvals.
7. **Experiment Designer** — Configurable numerical/categorical schema & constraints + 15-node LangGraph workflow & human approval gates.
8. **Experiment Analysis** — CSV upload, column mapping, unit normalization, outlier/missing controls, provenance separation, and Plotly trends.
9. **Optimization Recommendations** — Dummy/RandomForest/GP training, constrained Bayesian optimization, BO vs. Random Search benchmark, and Plotly diagnostics.
10. **Research Reports** — 11-section epistemic-separated audit reports with SHA-256 verification and Markdown/JSON export.
11. **Settings** — Public runtime config diagnostics, backend readiness probe, workflow poll interval, and verified cloud limits.

---

## 🧱 Project Structure

```text
LabGenius.ai/
├─ frontend/                        # Next.js 15 + React 19 + Tailwind v4 + Plotly (Vercel)
│  └─ vercel.json
├─ backend/                         # Python 3.12 + FastAPI + RDKit + LangGraph (Railway)
│  ├─ railway.toml
│  └─ start.sh
├─ infrastructure/                  # Docker Compose (pgvector:pg16) & Supabase Storage/RLS SQL
│  ├─ docker-compose.yml
│  └─ supabase/storage_and_rls.sql
├─ docs/                            # System architecture & cloud rollout guides
│  └─ module-12-deployment-and-acceptance.md
├─ scripts/                         # Local verification helper
│  └─ verify-local.sh
├─ .github/workflows/ci.yml         # Ruff, Mypy, Pytest, ESLint, Vitest, Playwright & secret scan
└─ README.md
```

---

## ⚙️ Installation & Local Setup

### 🐳 Quick Start (Docker Compose)

Spin up PostgreSQL (`pgvector/pgvector:pg16`), Alembic migrations, backend, and frontend in one command:

```bash
cp infrastructure/.env.example infrastructure/.env
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml up --build
```

* **Frontend:** `http://localhost:3000` (`GET /api/health`)
* **Backend OpenAPI Docs:** `http://localhost:8000/api/v1/docs`
* **Backend Health:** `http://localhost:8000/api/v1/health`

---

### 🧩 Independent Local Development & Testing

#### 1️⃣ Backend (Python 3.12 + FastAPI)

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

#### 2️⃣ Frontend (Next.js 15 + TypeScript)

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

---

## 🚀 Cloud Deployment & Operational Limits

The repository is configured for **Vercel** (`frontend/`), **Railway** (`backend/`), and **Supabase** (`infrastructure/supabase/storage_and_rls.sql`), backed by a full GitHub Actions CI pipeline (`.github/workflows/ci.yml`) covering Ruff, Mypy, Pytest, Alembic SQL checks, ESLint, TypeScript, Vitest, Next.js build, Playwright E2E, Docker Compose validation, and secret-leak scanning.

* **Deployment & Acceptance Guide:** See [`docs/module-12-deployment-and-acceptance.md`](docs/module-12-deployment-and-acceptance.md) for step-by-step cloud rollout, Storage RLS setup, and the 13-step acceptance checklist.
* **Verified Free-Tier Limits:** Accounts for Railway (0.5 GB RAM / sleep), Supabase (500 MB DB / 7-day pause), Vercel Hobby (non-commercial rule), and Gemini RPD caps.

---

## 👨‍💻 Developer

**Project Lead:** Shaneshraje Kadu  
**Institute:** IIT (BHU), Varanasi

---

## 📜 License

This project is released under the **MIT License**.

---

## 📬 Contact

📧 *[[shaneshraje@gmail.com](mailto:shaneshraje@gmail.com)]*  
🌐 GitHub: [@ShaneshrajeK](https://github.com/ShaneshrajeK)

---

> 🔬 *“From raw literature to Bayesian-optimized discovery — LabGenius.ai.”*

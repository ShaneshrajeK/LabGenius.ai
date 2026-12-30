# LABGENIUS Infrastructure & Deployment Guide (Module 02)

## Local Development (Docker Compose)

1. Copy the environment template:
   ```bash
   cp infrastructure/.env.example infrastructure/.env
   ```
2. Start PostgreSQL (`pgvector/pgvector:pg16`), run Alembic migrations, and launch both services:
   ```bash
   docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml up --build
   ```
3. Verify endpoints:
   - Frontend: `http://localhost:3000` (`GET /api/health`)
   - Backend API docs: `http://localhost:8000/api/v1/docs`
   - Backend readiness: `http://localhost:8000/api/v1/health/ready`

## Independent Production Deployment Topology

- **Frontend (`frontend/`) → Vercel Hobby**
  - Root directory: `frontend`
  - Environment variables: `NEXT_PUBLIC_APP_ENV`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
  - Never expose server-side secrets (`DATABASE_URL`, `SUPABASE_JWT_SECRET`, `GEMINI_API_KEY`) in Vercel `NEXT_PUBLIC_*` variables.
- **Backend (`backend/`) → Railway Free (`backend/Dockerfile`)**
  - Root directory: `backend`
  - Healthcheck path: `/api/v1/health/live`
  - IPv4 database routing:
    - `DATABASE_URL` → Supabase **Transaction Pooler** (`:6543`, IPv4)
    - `DIRECT_MIGRATION_DATABASE_URL` → Supabase **Session Pooler** (`:5432`, IPv4)
  - Note: Do **not** use `db.<ref>.supabase.co:5432` from Railway because Railway outbound networking is IPv4-only and Supabase direct hosts are IPv6-only.
- **Database / Auth → Supabase Free**
  - 500 MB database ceiling (`DB_WARN_THRESHOLD_MB=325`, `DB_HARD_BLOCK_MB=400`)
  - No Redis, Celery, Kubernetes, Qdrant, or Neo4j services are provisioned.

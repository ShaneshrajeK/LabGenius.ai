#!/usr/bin/env sh
set -eu

if [ "${RUN_MIGRATIONS_ON_BOOT:-false}" = "true" ]; then
  echo "Running Alembic migrations against DIRECT_MIGRATION_DATABASE_URL..."
  alembic upgrade head
fi

# Keep worker count bounded (default 1) to respect Railway Free (0.5 GB RAM) & Hobby limits.
WORKERS="${WEB_CONCURRENCY:-1}"
exec uvicorn app.main:app \
  --host 0.0.0.0 \
  --port "${PORT:-8000}" \
  --workers "${WORKERS}" \
  --proxy-headers \
  --forwarded-allow-ips="*"

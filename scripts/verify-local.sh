#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "==> [1/4] Checking for client secret leaks and committed .env files"
if grep -rnE "NEXT_PUBLIC_(GEMINI_API_KEY|SUPABASE_SERVICE_ROLE_KEY|DATABASE_URL|DIRECT_MIGRATION_DATABASE_URL|SUPABASE_JWT_SECRET)" frontend/src frontend/.env.example; then
  echo "ERROR: Server-only secret found in NEXT_PUBLIC_ variables."
  exit 1
fi

if find . -maxdepth 3 -name ".env" -o -name ".env.local" | grep -q .; then
  echo "WARNING: Local .env file present; ensure it remains gitignored."
fi

echo "==> [2/4] Compiling Python sources and running stdlib unit tests"
find backend -name "*.py" | sort | xargs python3 -m py_compile
python3 -m unittest discover -s backend/tests -p "test_*_unit.py" -v

echo "==> [3/4] Running full backend toolchain (if installed)"
if command -v pytest >/dev/null 2>&1; then
  (
    cd backend
    if command -v ruff >/dev/null 2>&1; then ruff check app tests alembic; fi
    if command -v mypy >/dev/null 2>&1; then mypy app; fi
    DATABASE_URL="postgresql+psycopg://u:p@localhost:6543/postgres" \
    DIRECT_MIGRATION_DATABASE_URL="postgresql+psycopg://u:p@localhost:5432/postgres" \
    SUPABASE_URL="https://example.supabase.co" \
    SUPABASE_JWT_SECRET="local-verify-only-placeholder-secret-32b" \
    pytest -v
  )
else
  echo "SKIP: pytest not installed in current shell."
fi

echo "==> [4/4] Running frontend checks (if dependencies installed)"
if [ -d "frontend/node_modules" ]; then
  (cd frontend && npm run lint && npm run typecheck && npm run test && npx playwright test --list)
else
  echo "SKIP: frontend/node_modules not installed."
fi

echo "Local verification completed."

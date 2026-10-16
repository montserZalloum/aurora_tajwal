#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
EXPECTED_DB="${1:-}"
[[ "$EXPECTED_DB" == tajwal_qa_gfva_* ]] || { echo 'GF verify A QA environment refused: database must use tajwal_qa_gfva_ prefix.' >&2; return 1 2>/dev/null || exit 1; }
[[ -r "$WORKTREE/.env" ]] || { echo 'GF verify A QA environment refused: worktree .env is missing.' >&2; return 1 2>/dev/null || exit 1; }

set -a
. "$WORKTREE/.env"
set +a
[[ -n "${SEED_DEFAULT_PASSWORD:-}" ]] || { echo 'GF verify A QA environment refused: seed login password is missing.' >&2; return 1 2>/dev/null || exit 1; }

# Every PostgreSQL URL inherited from the worktree .env must point only at this clone.
export GFVA_EXPECTED_DB="$EXPECTED_DB"
eval "$(python3 - <<'PY'
import os, shlex
from urllib.parse import urlsplit, urlunsplit
expected = os.environ['GFVA_EXPECTED_DB']
found = False
for name, value in os.environ.items():
    if name == 'DATABASE_URL' or name.endswith('_DATABASE_URL'):
        if not value.startswith(('postgres://', 'postgresql://')):
            continue
        parts = urlsplit(value)
        rewritten = urlunsplit((parts.scheme, parts.netloc, '/' + expected, parts.query, parts.fragment))
        print(f'export {name}=' + shlex.quote(rewritten))
        if name == 'DATABASE_URL': found = True
if not found:
    raise SystemExit('GF verify A QA environment refused: DATABASE_URL is missing from .env')
PY
)"

unset PGSERVICE PGHOSTADDR PGSERVICEFILE || true
export GFVA_DATABASE_URL="postgres://tajwal:tajwal@localhost:5433/$EXPECTED_DB"
export DATABASE_URL="$GFVA_DATABASE_URL"
export QA_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_EXPECTED_DB="$EXPECTED_DB"
export GFVA_API_PORT=3741 GFVA_APP_PORT=4941
export QA_API_PORT="$GFVA_API_PORT" QA_APP_PORT="$GFVA_APP_PORT"
export TAJWAL_E2E_API_PORT="$GFVA_API_PORT" TAJWAL_E2E_APP_PORT="$GFVA_APP_PORT" TAJWAL_E2E_WORKTREE="$WORKTREE"
export PGHOST=localhost PGPORT=5433 PGUSER=tajwal PGPASSWORD=tajwal PGDATABASE="$EXPECTED_DB" POSTGRES_DB="$EXPECTED_DB"
export TZ=Asia/Amman TAJWAL_E2E_RUN_DIR="$RUN_DIR"
export GFVA_API_PID_FILE="$SCRIPT_DIR/api.pid" GFVA_APP_PID_FILE="$SCRIPT_DIR/app.pid"
export RUN_DIR WORKTREE EXPECTED_DB

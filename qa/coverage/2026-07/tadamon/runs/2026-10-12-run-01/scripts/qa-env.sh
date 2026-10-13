#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
EXPECTED_DB="${1:-}"
case "$EXPECTED_DB" in
  tajwal_qa_tadamon_202607|tajwal_qa_tadamon_202607_snap_p0|tajwal_qa_tadamon_202607_snap_world|tajwal_qa_tadamon_202607_snap_imported|tajwal_qa_tadamon_202607_snap_sheets_approved|tajwal_qa_tadamon_202607_snap_computed|tajwal_qa_tadamon_202607_snap_smoke_actions|tajwal_qa_tadamon_202607_snap_smoke_imported|tajwal_qa_tadamon_202607_r2|tajwal_qa_tadamon_202607_r2_snap_imported|tajwal_qa_tadamon_202607_r2_snap_sheets_approved|tajwal_qa_tadamon_202607_r2_snap_computed|tajwal_qa_tadamon_202607_r2_snap_final|tajwal_qa_tadamon_202607_r2_snap_smoke_p8) ;;
  *) echo 'Tadamon QA environment refused: database is not allowlisted.' >&2; return 1 2>/dev/null || exit 1 ;;
esac

[[ -r "$WORKTREE/.env" ]] || { echo 'Tadamon QA environment refused: worktree .env is missing.' >&2; return 1 2>/dev/null || exit 1; }
set -a
. "$WORKTREE/.env"
set +a
[[ -n "${SEED_DEFAULT_PASSWORD:-}" ]] || { echo 'Tadamon QA environment refused: SEED_DEFAULT_PASSWORD is missing.' >&2; return 1 2>/dev/null || exit 1; }
export TAD_EXPECTED_DB="$EXPECTED_DB"

# Point every PostgreSQL URL from the copied root .env at this allowlisted target.
eval "$(python3 - <<'PY'
import os, shlex
from urllib.parse import urlsplit, urlunsplit
expected = os.environ['TAD_EXPECTED_DB']
found = False
for name, value in os.environ.items():
    if name == 'DATABASE_URL' or name.endswith('_DATABASE_URL'):
        if not value.startswith(('postgres://', 'postgresql://')):
            continue
        parts = urlsplit(value)
        print(f'export {name}=' + shlex.quote(urlunsplit((parts.scheme, parts.netloc, '/' + expected, parts.query, parts.fragment))))
        if name == 'DATABASE_URL': found = True
if not found:
    raise SystemExit('DATABASE_URL is missing from the copied .env')
PY
)"
unset PGSERVICE PGHOSTADDR PGSERVICEFILE || true
eval "$(python3 - <<'PY'
import os, shlex
from urllib.parse import urlsplit, unquote, parse_qs
p = urlsplit(os.environ['DATABASE_URL'])
values = {'PGHOST': p.hostname or '', 'PGPORT': str(p.port or 5432), 'PGUSER': unquote(p.username or ''), 'PGPASSWORD': unquote(p.password or '')}
sslmode = parse_qs(p.query).get('sslmode')
if sslmode: values['PGSSLMODE'] = sslmode[0]
for key, value in values.items(): print('export ' + key + '=' + shlex.quote(value))
PY
)"

export RUN_DIR WORKTREE EXPECTED_DB
export QA_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_EXPECTED_DB="$EXPECTED_DB"
export TAD_EXPECTED_DB="$EXPECTED_DB"
export TAD_RUN_DB="${EXPECTED_DB%%_snap_*}"
export TAD_API_PORT=3570 TAD_APP_PORT=4743
export PORT="$TAD_API_PORT" QA_API_PORT="$TAD_API_PORT" QA_APP_PORT="$TAD_APP_PORT"
export TAJWAL_E2E_API_PORT="$TAD_API_PORT" TAJWAL_E2E_APP_PORT="$TAD_APP_PORT" TAJWAL_E2E_WORKTREE="$WORKTREE"
export PGDATABASE="$EXPECTED_DB" POSTGRES_DB="$EXPECTED_DB"
export TZ=Asia/Amman TAJWAL_E2E_RUN_DIR="$RUN_DIR"
export QA_API_PID_FILE="$SCRIPT_DIR/api-3570.pid" QA_APP_PID_FILE="$SCRIPT_DIR/app-4743.pid"

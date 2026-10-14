#!/usr/bin/env bash
# Guarded environment for the QB3 World B controls retest. Source; do not execute.
set -eo pipefail

if [[ -z "${BASH_VERSION:-}" ]]; then
  echo 'B3C environment refused: source this file from bash so path guards work.' >&2
  return 1 2>/dev/null || exit 1
fi

B3C_SCRIPT_DIR="$(cd -- "$(dirname -- "$BASH_SOURCE")" && pwd)"
B3C_DIR="$(cd -- "$B3C_SCRIPT_DIR/.." && pwd)"
B3C_CONTROL_DIR="$B3C_DIR/controls"
B3C_WORKTREE="$(git -C "$B3C_SCRIPT_DIR" rev-parse --show-toplevel)"
B3C_DB="tajwal_qa_gx_b3c"
B3C_SOURCE_DB="tajwal_qa_gx_b2_snap_final"
B3C_EXPECTED_WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb3"

[[ "$B3C_WORKTREE" == "$B3C_EXPECTED_WORKTREE" ]] || { echo 'B3C environment refused: unexpected worktree.' >&2; return 1 2>/dev/null || exit 1; }
if [[ $# -gt 0 && "$1" != "$B3C_DB" ]]; then
  echo 'B3C environment refused: only tajwal_qa_gx_b3c is allowed.' >&2
  return 1 2>/dev/null || exit 1
fi
[[ -f "$B3C_WORKTREE/.env" ]] || { echo 'B3C environment refused: private worktree .env is missing.' >&2; return 1 2>/dev/null || exit 1; }

set -a
. "$B3C_WORKTREE/.env"
set +a

# Repoint every PostgreSQL URL to the isolated B3C database; reject non-local URLs.
eval "$(python3 - "$B3C_DB" <<'PYURL'
import os, shlex, sys
from urllib.parse import urlsplit, urlunsplit
expected = sys.argv[1]
found = False
for name, value in os.environ.items():
    if value.startswith(('postgres://', 'postgresql://')):
        p = urlsplit(value)
        if p.hostname not in ('localhost', '127.0.0.1') or (p.port or 5432) != 5433:
            raise SystemExit('B3C environment refused: PostgreSQL URLs must use localhost:5433.')
        print('export ' + name + '=' + shlex.quote(urlunsplit((p.scheme, p.netloc, '/' + expected, p.query, p.fragment))))
        if name == 'DATABASE_URL': found = True
if not found: raise SystemExit('B3C environment refused: DATABASE_URL is missing.')
PYURL
)"

[[ -n "$SEED_DEFAULT_PASSWORD" ]] || { echo 'B3C environment refused: private seed credential is missing.' >&2; return 1 2>/dev/null || exit 1; }
unset PGSERVICE PGSERVICEFILE PGHOSTADDR VITE_DEV_SUPERADMIN_LOGIN VITE_DEV_SUPERADMIN_PASSWORD || true
eval "$(python3 - <<'PYPG'
import os, shlex
from urllib.parse import urlsplit, unquote, parse_qs
p = urlsplit(os.environ['DATABASE_URL'])
if unquote(p.path.lstrip('/').split('/', 1)[0]) != 'tajwal_qa_gx_b3c':
    raise SystemExit('B3C environment refused: DATABASE_URL does not target the B3C DB.')
values = {'PGHOST': p.hostname or '', 'PGPORT': str(p.port or 5432), 'PGUSER': unquote(p.username or ''), 'PGPASSWORD': unquote(p.password or '')}
ssl = parse_qs(p.query).get('sslmode')
for key, value in values.items(): print('export ' + key + '=' + shlex.quote(value))
if ssl: print('export PGSSLMODE=' + shlex.quote(ssl[0]))
else: print('unset PGSSLMODE')
PYPG
)"

export B3C_DB B3C_SOURCE_DB B3C_DIR B3C_CONTROL_DIR B3C_WORKTREE
export QA_EXPECTED_DB="$B3C_DB" TAJWAL_E2E_EXPECTED_DB="$B3C_DB"
export PGDATABASE="$B3C_DB" POSTGRES_DB="$B3C_DB"
export QA_API_PORT=3623 QA_APP_PORT=4623 PORT=3623
export TAJWAL_E2E_API_PORT=3623 TAJWAL_E2E_APP_PORT=4623
export TAJWAL_E2E_WORKTREE="$B3C_WORKTREE" TAJWAL_E2E_RUN_DIR="$B3C_CONTROL_DIR"
export QA_RUN_DIR="$B3C_CONTROL_DIR"
export B3C_API_PID_FILE="$B3C_DIR/runtime/api-3623-controls.pid"
export B3C_APP_PID_FILE="$B3C_DIR/runtime/app-4623-controls.pid"
export TZ=Asia/Amman

#!/usr/bin/env bash
# Guarded environment for the QB1 Delta-2 retest. Source; do not execute.
set -euo pipefail

R2_SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
R2_DIR="$(cd -- "$R2_SCRIPT_DIR/.." && pwd)"
R2_RUN_DIR="$(cd -- "$R2_DIR/.." && pwd)"
R2_WORKTREE="$(git -C "$R2_SCRIPT_DIR" rev-parse --show-toplevel)"
R2_DB="tajwal_qa_gx_b1r2"
R2_SOURCE_DB="tajwal_qa_gx_b1_snap_final"
R2_EXPECTED_WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1"

[[ "$R2_WORKTREE" == "$R2_EXPECTED_WORKTREE" ]] || { echo 'R2 environment refused: unexpected worktree.' >&2; return 1 2>/dev/null || exit 1; }
[[ "${1:-$R2_DB}" == "$R2_DB" ]] || { echo 'R2 environment refused: only tajwal_qa_gx_b1r2 is allowed.' >&2; return 1 2>/dev/null || exit 1; }
[[ -f "$R2_WORKTREE/.env" ]] || { echo 'R2 environment refused: private worktree .env is missing.' >&2; return 1 2>/dev/null || exit 1; }

set -a
. "$R2_WORKTREE/.env"
set +a

# Repoint every private local PostgreSQL URL to the one R2 DB. Fail closed for any
# non-local/non-5433 connection; values are captured by eval and never printed.
eval "$(python3 - "$R2_DB" <<'PYURL'
import os, shlex, sys
from urllib.parse import urlsplit, urlunsplit
expected = sys.argv[1]
found = False
for name, value in os.environ.items():
    if value.startswith(('postgres://', 'postgresql://')):
        p = urlsplit(value)
        if p.hostname not in ('localhost', '127.0.0.1') or (p.port or 5432) != 5433:
            raise SystemExit('R2 environment refused: PostgreSQL URLs must use localhost:5433.')
        print('export ' + name + '=' + shlex.quote(urlunsplit((p.scheme, p.netloc, '/' + expected, p.query, p.fragment))))
        if name == 'DATABASE_URL': found = True
if not found: raise SystemExit('R2 environment refused: DATABASE_URL is missing.')
PYURL
)"

[[ -n "${SEED_DEFAULT_PASSWORD:-}" ]] || { echo 'R2 environment refused: private seed credential is missing.' >&2; return 1 2>/dev/null || exit 1; }
unset PGSERVICE PGSERVICEFILE PGHOSTADDR || true
eval "$(python3 - <<'PYPG'
import os, shlex
from urllib.parse import urlsplit, unquote, parse_qs
p = urlsplit(os.environ['DATABASE_URL'])
if unquote(p.path.lstrip('/').split('/', 1)[0]) != 'tajwal_qa_gx_b1r2':
    raise SystemExit('R2 environment refused: DATABASE_URL does not target the R2 DB.')
values = {'PGHOST': p.hostname or '', 'PGPORT': str(p.port or 5432), 'PGUSER': unquote(p.username or ''), 'PGPASSWORD': unquote(p.password or '')}
ssl = parse_qs(p.query).get('sslmode')
for key, value in values.items(): print('export ' + key + '=' + shlex.quote(value))
if ssl: print('export PGSSLMODE=' + shlex.quote(ssl[0]))
else: print('unset PGSSLMODE')
PYPG
)"

export R2_DB R2_SOURCE_DB R2_DIR R2_RUN_DIR R2_WORKTREE
export QA_EXPECTED_DB="$R2_DB" TAJWAL_E2E_EXPECTED_DB="$R2_DB"
export PGDATABASE="$R2_DB" POSTGRES_DB="$R2_DB"
export QA_API_PORT=3621 QA_APP_PORT=4621
export TAJWAL_E2E_API_PORT=3621 TAJWAL_E2E_APP_PORT=4621
export TAJWAL_E2E_WORKTREE="$R2_WORKTREE" TAJWAL_E2E_RUN_DIR="$R2_DIR"
export QA_RUN_DIR="$R2_DIR"
export R2_API_PID_FILE="$R2_DIR/runtime/api-3621.pid" R2_APP_PID_FILE="$R2_DIR/runtime/app-4621.pid"
export R2_RELEASE_COMMIT="${TAJWAL_GX_B1_R2_RELEASE_COMMIT:-}"
export TZ=Asia/Amman

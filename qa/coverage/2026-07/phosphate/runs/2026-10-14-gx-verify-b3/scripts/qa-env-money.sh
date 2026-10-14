#!/usr/bin/env bash
# Guarded environment for the QB1 Delta-2 retest. Source; do not execute.
set -euo pipefail

B3_SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
B3_DIR="$(cd -- "$B3_SCRIPT_DIR/.." && pwd)"
B3_RUN_DIR="$(cd -- "$B3_DIR/.." && pwd)"
B3_WORKTREE="$(git -C "$B3_SCRIPT_DIR" rev-parse --show-toplevel)"
B3_DB="tajwal_qa_gx_b3m"
B3_SOURCE_DB="tajwal_qa_gx_b1r2_snap_g27"
B3_EXPECTED_WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb3"

[[ "$B3_WORKTREE" == "$B3_EXPECTED_WORKTREE" ]] || { echo 'B3 environment refused: unexpected worktree.' >&2; return 1 2>/dev/null || exit 1; }
[[ "${1:-$B3_DB}" == "$B3_DB" ]] || { echo 'B3 environment refused: only tajwal_qa_gx_b3m is allowed.' >&2; return 1 2>/dev/null || exit 1; }
[[ -f "$B3_WORKTREE/.env" ]] || { echo 'B3 environment refused: private worktree .env is missing.' >&2; return 1 2>/dev/null || exit 1; }

set -a
. "$B3_WORKTREE/.env"
set +a

# Repoint every private local PostgreSQL URL to the one B3 DB. Fail closed for any
# non-local/non-5433 connection; values are captured by eval and never printed.
eval "$(python3 - "$B3_DB" <<'PYURL'
import os, shlex, sys
from urllib.parse import urlsplit, urlunsplit
expected = sys.argv[1]
found = False
for name, value in os.environ.items():
    if value.startswith(('postgres://', 'postgresql://')):
        p = urlsplit(value)
        if p.hostname not in ('localhost', '127.0.0.1') or (p.port or 5432) != 5433:
            raise SystemExit('B3 environment refused: PostgreSQL URLs must use localhost:5433.')
        print('export ' + name + '=' + shlex.quote(urlunsplit((p.scheme, p.netloc, '/' + expected, p.query, p.fragment))))
        if name == 'DATABASE_URL': found = True
if not found: raise SystemExit('B3 environment refused: DATABASE_URL is missing.')
PYURL
)"

[[ -n "${SEED_DEFAULT_PASSWORD:-}" ]] || { echo 'B3 environment refused: private seed credential is missing.' >&2; return 1 2>/dev/null || exit 1; }
unset PGSERVICE PGSERVICEFILE PGHOSTADDR || true
eval "$(python3 - <<'PYPG'
import os, shlex
from urllib.parse import urlsplit, unquote, parse_qs
p = urlsplit(os.environ['DATABASE_URL'])
if unquote(p.path.lstrip('/').split('/', 1)[0]) != 'tajwal_qa_gx_b3m':
    raise SystemExit('B3 environment refused: DATABASE_URL does not target the B3 DB.')
values = {'PGHOST': p.hostname or '', 'PGPORT': str(p.port or 5432), 'PGUSER': unquote(p.username or ''), 'PGPASSWORD': unquote(p.password or '')}
ssl = parse_qs(p.query).get('sslmode')
for key, value in values.items(): print('export ' + key + '=' + shlex.quote(value))
if ssl: print('export PGSSLMODE=' + shlex.quote(ssl[0]))
else: print('unset PGSSLMODE')
PYPG
)"

export B3_DB B3_SOURCE_DB B3_DIR B3_RUN_DIR B3_WORKTREE
export QA_EXPECTED_DB="$B3_DB" TAJWAL_E2E_EXPECTED_DB="$B3_DB"
export PGDATABASE="$B3_DB" POSTGRES_DB="$B3_DB"
export QA_API_PORT=3623 QA_APP_PORT=4623
export TAJWAL_E2E_API_PORT=3623 TAJWAL_E2E_APP_PORT=4623
export TAJWAL_E2E_WORKTREE="$B3_WORKTREE" TAJWAL_E2E_RUN_DIR="$B3_DIR"
export QA_RUN_DIR="$B3_DIR"
export B3_API_PID_FILE="$B3_DIR/runtime/api-3623.pid" B3_APP_PID_FILE="$B3_DIR/runtime/app-4623.pid"
export B3_RELEASE_COMMIT="${TAJWAL_GX_B1_B3_RELEASE_COMMIT:-}"
export TZ=Asia/Amman

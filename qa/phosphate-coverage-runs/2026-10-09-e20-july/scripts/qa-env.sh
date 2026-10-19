#!/usr/bin/env bash
# Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
# E20 July QA environment. Rewrites every PostgreSQL URL from the copied worktree env to the isolated clone.
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july"
WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20"
EXPECTED_DB="tajwal_qa_e20jul"
[[ -f "$WORKTREE/.env" ]] || { echo 'QA environment error: worktree .env is missing' >&2; return 1 2>/dev/null || exit 1; }
set -a
. "$WORKTREE/.env"
set +a
eval "$(python3 - <<'PYURL'
import os, shlex
from urllib.parse import urlsplit, urlunsplit
expected = 'tajwal_qa_e20jul'
for name, value in os.environ.items():
    if value.startswith(('postgres://', 'postgresql://')):
        p = urlsplit(value)
        print('export ' + name + '=' + shlex.quote(urlunsplit((p.scheme, p.netloc, '/' + expected, p.query, p.fragment))))
PYURL
)"
[[ -n "${DATABASE_URL:-}" ]] || { echo 'QA environment error: DATABASE_URL missing' >&2; return 1 2>/dev/null || exit 1; }
unset PGSERVICE PGHOSTADDR PGSERVICEFILE || true
eval "$(python3 - <<'PYPG'
import os, shlex
from urllib.parse import urlsplit, unquote, parse_qs
p = urlsplit(os.environ['DATABASE_URL'])
values = {'PGHOST': p.hostname or '', 'PGPORT': str(p.port or 5432), 'PGUSER': unquote(p.username or ''), 'PGPASSWORD': unquote(p.password or ''), 'PGDATABASE': 'tajwal_qa_e20jul', 'POSTGRES_DB': 'tajwal_qa_e20jul'}
sslmode = parse_qs(p.query).get('sslmode')
if sslmode: values['PGSSLMODE'] = sslmode[0]
for key, value in values.items(): print('export ' + key + '=' + shlex.quote(value))
PYPG
)"
export RUN_DIR WORKTREE EXPECTED_DB
export QA_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_EXPECTED_DB="$EXPECTED_DB"
export PORT=3540 QA_API_PORT=3540 QA_APP_PORT=4713
export TAJWAL_E2E_API_PORT=3540 TAJWAL_E2E_APP_PORT=4713 TAJWAL_E2E_WORKTREE="$WORKTREE"
export TZ=Asia/Amman TAJWAL_E2E_RUN_DIR="$RUN_DIR"
export QA_API_PID_FILE="$RUN_DIR/scripts/api-3540.pid" QA_APP_PID_FILE="$RUN_DIR/scripts/app-4713.pid"

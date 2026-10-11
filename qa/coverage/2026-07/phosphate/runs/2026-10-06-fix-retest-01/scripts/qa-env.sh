#!/usr/bin/env bash
# Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
# Source only after selecting one of the isolated retest clones.
set -euo pipefail
WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa"
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01"
case "${1:-}" in
  a) EXPECTED_DB="tajwal_qa_pfr_a" ;;
  b) EXPECTED_DB="tajwal_qa_pfr_b" ;;
  *) echo "Usage: source scripts/qa-env.sh a|b" >&2; return 2 2>/dev/null || exit 2 ;;
esac
[[ -f "$WORKTREE/.env" ]] || { echo "QA env missing worktree .env" >&2; return 1 2>/dev/null || exit 1; }
set -a
. "$WORKTREE/.env"
set +a
# Rebase every PostgreSQL URL from the copied worktree env onto the selected clone.
eval "$(python3 - "$EXPECTED_DB" <<'PYURL'
import os, shlex, sys
from urllib.parse import urlsplit, urlunsplit
expected=sys.argv[1]
for name,value in os.environ.items():
    if value.startswith(('postgres://','postgresql://')):
        p=urlsplit(value)
        print('export '+name+'='+shlex.quote(urlunsplit((p.scheme,p.netloc,'/'+expected,p.query,p.fragment))))
PYURL
)"
[[ -n "${DATABASE_URL:-}" ]] || { echo "DATABASE_URL missing" >&2; return 1 2>/dev/null || exit 1; }
unset PGSERVICE PGHOSTADDR PGSERVICEFILE || true
eval "$(python3 - <<'PYPG'
import os, shlex
from urllib.parse import urlsplit, unquote, parse_qs
p=urlsplit(os.environ['DATABASE_URL'])
values={'PGHOST':p.hostname or '', 'PGPORT':str(p.port or 5432), 'PGUSER':unquote(p.username or ''), 'PGPASSWORD':unquote(p.password or '')}
sslmode=parse_qs(p.query).get('sslmode')
if sslmode: values['PGSSLMODE']=sslmode[0]
for key,value in values.items(): print('export '+key+'='+shlex.quote(value))
PYPG
)"
export WORKTREE RUN_DIR EXPECTED_DB
export QA_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_EXPECTED_DB="$EXPECTED_DB"
export PGDATABASE="$EXPECTED_DB" POSTGRES_DB="$EXPECTED_DB"
export PORT=3520 QA_API_PORT=3520 QA_APP_PORT=4693
export TAJWAL_E2E_API_PORT=3520 TAJWAL_E2E_APP_PORT=4693 TAJWAL_E2E_WORKTREE="$WORKTREE"
export TZ=Asia/Amman TAJWAL_E2E_RUN_DIR="$RUN_DIR"
export QA_API_PID_FILE="$RUN_DIR/scripts/api-3520.pid" QA_APP_PID_FILE="$RUN_DIR/scripts/app-4693.pid"

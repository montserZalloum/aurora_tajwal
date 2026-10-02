#!/usr/bin/env bash
# Source only through qa-run-rt.sh. Select one of the two exact retest DBs and
# rewrite every PostgreSQL URL/libpq selector before the shared DB guard runs.
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03"
WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03rt"
HARNESS_DIR="/Users/montaser/projects/corex-customers/tajwal-qa-work/harness"
case "${1:-}" in
  closed) EXPECTED_DB="tajwal_qa_e2e_r03rt_closed"; TEMPLATE_DB="tajwal_qa_e2e_r03" ;;
  open) EXPECTED_DB="tajwal_qa_e2e_r03rt_open"; TEMPLATE_DB="tajwal_qa_e2e_r03_snap_ac1b" ;;
  *) echo 'Retest environment requires --db closed or --db open' >&2; return 2 2>/dev/null || exit 2 ;;
esac
export EXPECTED_DB TEMPLATE_DB

if [[ ! -f "$WORKTREE/.env" ]]; then
  echo 'Retest environment error: wt-r03rt/.env is missing' >&2
  return 1 2>/dev/null || exit 1
fi
set -a
. "$WORKTREE/.env"
set +a

eval "$(python3 - <<'PYURL'
import os, shlex
from urllib.parse import urlsplit, urlunsplit
expected = os.environ['EXPECTED_DB']
for name, value in os.environ.items():
    if value.startswith(('postgres://', 'postgresql://')):
        p = urlsplit(value)
        print('export ' + name + '=' + shlex.quote(urlunsplit((p.scheme,p.netloc,'/'+expected,p.query,p.fragment))))
PYURL
)"
[[ -n "${DATABASE_URL:-}" ]] || { echo 'Retest environment error: DATABASE_URL missing' >&2; return 1 2>/dev/null || exit 1; }

unset PGSERVICE PGHOSTADDR PGSERVICEFILE || true
eval "$(python3 - <<'PYPG'
import os, shlex
from urllib.parse import urlsplit, unquote, parse_qs
p = urlsplit(os.environ['DATABASE_URL'])
values = {'PGHOST':p.hostname or '', 'PGPORT':str(p.port or 5432), 'PGUSER':unquote(p.username or ''), 'PGPASSWORD':unquote(p.password or '')}
q = parse_qs(p.query)
if 'sslmode' in q: values['PGSSLMODE'] = q['sslmode'][0]
for key,value in values.items(): print('export '+key+'='+shlex.quote(value))
PYPG
)"
export RUN_DIR WORKTREE HARNESS_DIR EXPECTED_DB TEMPLATE_DB
export QA_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_EXPECTED_DB="$EXPECTED_DB"
export PGDATABASE="$EXPECTED_DB" POSTGRES_DB="$EXPECTED_DB"
export QA_API_PORT=3301 QA_APP_PORT=4474
export QA_API_PID_FILE="$HARNESS_DIR/api-3301.pid" QA_APP_PID_FILE="$HARNESS_DIR/app-4474.pid"
export PORT=3301 TAJWAL_E2E_API_PORT=3301 TAJWAL_E2E_APP_PORT=4474 TAJWAL_E2E_WORKTREE="$WORKTREE"
export TZ=Asia/Amman

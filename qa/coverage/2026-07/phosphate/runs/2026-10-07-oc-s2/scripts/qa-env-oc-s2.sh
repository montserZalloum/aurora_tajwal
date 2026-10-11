#!/usr/bin/env bash
set -euo pipefail
WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2"
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-07-oc-s2"
EXPECTED_DB="tajwal_qa_oc_s2"
[[ -f "$WORKTREE/.env" ]] || { echo "QA env missing worktree .env" >&2; return 1 2>/dev/null || exit 1; }
set -a
. "$WORKTREE/.env"
set +a
QA_USER_PASSWORD_FILE="/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password"
[[ -r "$QA_USER_PASSWORD_FILE" ]] || { echo "Private QA user password file is unavailable" >&2; return 1 2>/dev/null || exit 1; }
TAJWAL_QA_INVITED_PASSWORD=''
IFS= read -r TAJWAL_QA_INVITED_PASSWORD < "$QA_USER_PASSWORD_FILE" || true
[[ -n "$SEED_DEFAULT_PASSWORD" ]] || { echo "Seed staff password is missing from the worktree env" >&2; return 1 2>/dev/null || exit 1; }
[[ -n "$TAJWAL_QA_INVITED_PASSWORD" ]] || { echo "Private QA invited-user password file is empty" >&2; return 1 2>/dev/null || exit 1; }
export SEED_DEFAULT_PASSWORD TAJWAL_QA_INVITED_PASSWORD TAJWAL_QA_INVITED_PASSWORD_FILE="$QA_USER_PASSWORD_FILE"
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
export PORT=3530 QA_API_PORT=3530 QA_APP_PORT=4703
export TAJWAL_E2E_API_PORT=3530 TAJWAL_E2E_APP_PORT=4703 TAJWAL_E2E_WORKTREE="$WORKTREE"
export TZ=Asia/Amman TAJWAL_E2E_RUN_DIR="$RUN_DIR"
export QA_API_PID_FILE="$RUN_DIR/scripts/api-3530.pid" QA_APP_PID_FILE="$RUN_DIR/scripts/app-4703.pid"

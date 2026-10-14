#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(cd -- "$SCRIPT_DIR/../../../../../../.." && pwd)"
EXPECTED_DB="${1:-}"
case "$EXPECTED_DB" in tajwal_qa_gx_a|tajwal_qa_gx_a_snap_imported|tajwal_qa_gx_a_snap_partial|tajwal_qa_gx_a_snap_sheets|tajwal_qa_gx_a_noholder|tajwal_qa_gx_a_smoke_e4|tajwal_qa_gx_a_smoke_a18_20261013a|tajwal_qa_gx_a_smoke_a18_20261013b|tajwal_qa_gx_a_g13_derived|tajwal_qa_gx_a_g03_dual|tajwal_qa_gx_a_g03_no_t2) ;; *) echo "QA environment error: database outside gx-qa-a allowlist" >&2; return 1 2>/dev/null || exit 1;; esac
[[ -f "$WORKTREE/.env" ]] || { echo "QA environment error: worktree .env missing" >&2; return 1 2>/dev/null || exit 1; }
set -a; . "$WORKTREE/.env"; set +a
eval "$(python3 - "$EXPECTED_DB" <<'PYURL'
import os,shlex,sys
from urllib.parse import urlsplit,urlunsplit
expected=sys.argv[1]; found=False
for name,value in os.environ.items():
    if value.startswith(('postgres://','postgresql://')):
        p=urlsplit(value); print('export '+name+'='+shlex.quote(urlunsplit((p.scheme,p.netloc,'/'+expected,p.query,p.fragment))))
        if name=='DATABASE_URL': found=True
if not found: raise SystemExit('DATABASE_URL missing after loading worktree .env')
PYURL
)"
[[ -n "${SEED_DEFAULT_PASSWORD:-}" ]] || { echo "QA environment error: seed credential missing" >&2; return 1 2>/dev/null || exit 1; }
if [[ -z "${TAJWAL_QA_INVITED_PASSWORD_FILE:-}" && -f "$WORKTREE/.env.gx-a-invited-password" ]]; then
  export TAJWAL_QA_INVITED_PASSWORD_FILE="$WORKTREE/.env.gx-a-invited-password"
fi
INVITED_USER_PASSWORD="${TAJWAL_QA_INVITED_PASSWORD:-${TAJWAL_E2E_INVITED_PASSWORD:-}}"
if [[ -z "$INVITED_USER_PASSWORD" && -n "${TAJWAL_QA_INVITED_PASSWORD_FILE:-}" ]]; then
  [[ -r "$TAJWAL_QA_INVITED_PASSWORD_FILE" ]] || { echo "QA environment error: invitation credential file unreadable" >&2; return 1 2>/dev/null || exit 1; }
  IFS= read -r INVITED_USER_PASSWORD < "$TAJWAL_QA_INVITED_PASSWORD_FILE" || true
fi
export INVITED_USER_PASSWORD
unset PGSERVICE PGHOSTADDR PGSERVICEFILE || true
eval "$(python3 - <<'PYPG'
import os,shlex
from urllib.parse import urlsplit,unquote,parse_qs
p=urlsplit(os.environ['DATABASE_URL']); values={'PGHOST':p.hostname or '', 'PGPORT':str(p.port or 5432), 'PGUSER':unquote(p.username or ''), 'PGPASSWORD':unquote(p.password or '')}
ssl=parse_qs(p.query).get('sslmode')
if ssl: values['PGSSLMODE']=ssl[0]
for key,value in values.items(): print('export '+key+'='+shlex.quote(value))
PYPG
)"
export RUN_DIR WORKTREE EXPECTED_DB QA_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_EXPECTED_DB="$EXPECTED_DB"
export PGDATABASE="$EXPECTED_DB" POSTGRES_DB="$EXPECTED_DB"
export PORT=3620 QA_API_PORT=3620 QA_APP_PORT=4620 TAJWAL_E2E_API_PORT=3620 TAJWAL_E2E_APP_PORT=4620 TAJWAL_E2E_WORKTREE="$WORKTREE"
export TZ=Asia/Amman TAJWAL_E2E_RUN_DIR="$RUN_DIR"
export QA_API_PID_FILE="$RUN_DIR/scripts/api-3620.pid" QA_APP_PID_FILE="$RUN_DIR/scripts/app-4620.pid"

#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(cd -- "$SCRIPT_DIR/../../../../../../.." && pwd)"
EXPECTED_DB="${1:-}"
case "$EXPECTED_DB" in tajwal_qa_gx_b2|tajwal_qa_gx_b2_noholder|tajwal_qa_gx_b2_snap_start|tajwal_qa_gx_b2_snap_controls|tajwal_qa_gx_b2_snap_final|tajwal_qa_gx_b2_noholder_snap_final) ;; *) echo "QA guard: outside qb2 allowlist" >&2; exit 1;; esac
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
export TAJWAL_QA_INVITED_PASSWORD_FILE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/.env.gx-a3-invited-password"
IFS= read -r INVITED_USER_PASSWORD < "$TAJWAL_QA_INVITED_PASSWORD_FILE" || true
export INVITED_USER_PASSWORD
export QA_SEED_PASSWORD="$SEED_DEFAULT_PASSWORD"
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
export QA_API_PORT=3622 QA_APP_PORT=4622 TAJWAL_E2E_API_PORT=3622 TAJWAL_E2E_APP_PORT=4622 TAJWAL_E2E_WORKTREE="$WORKTREE"
export TZ=Asia/Amman TAJWAL_E2E_RUN_DIR="$RUN_DIR"
export QA_API_PID_FILE="$RUN_DIR/scripts/api-3622.pid" QA_APP_PID_FILE="$RUN_DIR/scripts/app-4622.pid"

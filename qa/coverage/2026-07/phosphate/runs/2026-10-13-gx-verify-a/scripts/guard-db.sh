#!/usr/bin/env bash
set -euo pipefail
TARGET="${QA_EXPECTED_DB:-}"
case "$TARGET" in tajwal_qa_gx_a|tajwal_qa_gx_a_snap_imported|tajwal_qa_gx_a_snap_sheets|tajwal_qa_gx_a_noholder|tajwal_qa_gx_a_smoke_e4|tajwal_qa_gx_a_smoke_a18_20261013a|tajwal_qa_gx_a_smoke_a18_20261013b|tajwal_qa_gx_a_g13_derived|tajwal_qa_gx_a_g03_dual|tajwal_qa_gx_a_g03_no_t2) ;; *) echo "DB guard FAILED: target outside gx-qa-a allowlist" >&2; exit 1;; esac
[[ "${TAJWAL_E2E_EXPECTED_DB:-}" == "$TARGET" && "${PGDATABASE:-}" == "$TARGET" ]] || { echo "DB guard FAILED: target mismatch" >&2; exit 1; }
python3 - "$DATABASE_URL" "$TARGET" <<'PY'
import sys
from urllib.parse import urlsplit,unquote
if unquote(urlsplit(sys.argv[1]).path.lstrip('/').split('/',1)[0])!=sys.argv[2]: raise SystemExit('DB guard FAILED: DATABASE_URL mismatch')
PY
actual="$(rtk proxy psql -X -q -A -t -v ON_ERROR_STOP=1 -d "$TARGET" -c 'BEGIN READ ONLY; SELECT current_database(); ROLLBACK')"
[[ "$(printf '%s' "$actual" | tail -n 1 | tr -d '\r')" == "$TARGET" ]] || { echo "DB guard FAILED: readback mismatch" >&2; exit 1; }
port_pids(){ lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
verify_process(){
  local pid="$1" port="$2" kind="$3" port_name=PORT; [[ "$kind" == app ]] && port_name=QA_APP_PORT
  python3 - "$pid" "$port" "$TARGET" "$WORKTREE" "$port_name" <<'PYPROC'
import re,subprocess,sys
from urllib.parse import urlsplit,unquote
pid,port,expected,worktree,port_name=sys.argv[1:];r=subprocess.run(['ps','eww','-p',pid,'-o','command='],capture_output=True,text=True);s=r.stdout
m=re.search(r'(?:^|\s)DATABASE_URL=(postgres(?:ql)?://[^\s]+)',s); db=unquote(urlsplit(m.group(1)).path.lstrip('/').split('/',1)[0]) if m else ''
if r.returncode or db!=expected or ('TAJWAL_E2E_WORKTREE='+worktree) not in s or not re.search(r'(?:^|\s)'+port_name+r'='+re.escape(port)+r'(?:\s|$)',s): raise SystemExit(1)
PYPROC
  [[ "$(port_pids "$port")" == "$pid" ]] || { echo "DB guard FAILED: PID does not own port $port" >&2; exit 1; }
}
if [[ "${1:-}" == --api ]]; then
  [[ -s "$QA_API_PID_FILE" ]] || { echo 'DB guard FAILED: API PID missing' >&2; exit 1; }
  pid="$(tr -d '[:space:]' < "$QA_API_PID_FILE")"; verify_process "$pid" 3620 api
  code="$(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' http://127.0.0.1:3620/api/health || true)"
  [[ "$code" =~ ^2[0-9][0-9]$ ]] || { echo "DB guard FAILED: API health $code" >&2; exit 1; }
fi
if [[ "${1:-}" == --app ]]; then
  [[ -s "$QA_APP_PID_FILE" ]] || { echo 'DB guard FAILED: app PID missing' >&2; exit 1; }
  pid="$(tr -d '[:space:]' < "$QA_APP_PID_FILE")"; verify_process "$pid" 4620 app
  headers="$(mktemp)"; code="$(curl -sS --max-time 8 -D "$headers" -o /dev/null -w '%{http_code}' http://127.0.0.1:4620/api/health || true)"; ok=0
  [[ "$code" =~ ^2[0-9][0-9]$ ]] && rg -qi '^x-qa-upstream-port: 3620\r?$' "$headers" && ok=1; rm -f "$headers"
  ((ok)) || { echo 'DB guard FAILED: app proxy did not prove API 3620' >&2; exit 1; }
fi
echo "DB guard OK for $TARGET (API 3620, app 4620)" >&2

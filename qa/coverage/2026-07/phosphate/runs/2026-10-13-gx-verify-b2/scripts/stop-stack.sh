#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
. "$SCRIPT_DIR/qa-env.sh" "${1:-}"
port_pids(){ lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
stop_one(){
  local port="$1" file="$2" port_name="$3"
  [[ -s "$file" ]] || return 0
  local pid; pid="$(tr -d '[:space:]' < "$file")"
  [[ "$(port_pids "$port")" == "$pid" ]] || { echo "Stop refused: port $port owner differs from recorded PID" >&2; return 1; }
  python3 - "$pid" "$port" "$EXPECTED_DB" "$WORKTREE" "$port_name" <<'PY'
import re,subprocess,sys
from urllib.parse import urlsplit,unquote
pid,port,db,worktree,pn=sys.argv[1:]
r=subprocess.run(['ps','eww','-p',pid,'-o','command='],capture_output=True,text=True); s=r.stdout
m=re.search(r'(?:^|\s)DATABASE_URL=(postgres(?:ql)?://[^\s]+)',s)
actual=unquote(urlsplit(m.group(1)).path.lstrip('/').split('/',1)[0]) if m else ''
if r.returncode or actual!=db or ('TAJWAL_E2E_WORKTREE='+worktree) not in s or not re.search(r'(?:^|\s)'+pn+r'='+re.escape(port)+r'(?:\s|$)',s): raise SystemExit('Stop refused: PID environment does not prove lane ownership')
PY
  kill -TERM "$pid"
  for _ in $(seq 1 30); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
  kill -0 "$pid" 2>/dev/null && kill -KILL "$pid"
  rm -f "$file"
}
stop_one 4622 "$QA_APP_PID_FILE" QA_APP_PORT
stop_one 3622 "$QA_API_PID_FILE" PORT
[[ -z "$(port_pids 3622)" && -z "$(port_pids 4622)" ]] || { echo 'A lane port remains occupied.' >&2; exit 1; }
echo 'Stopped only the PID-verified gx-qa-b2 stack.'

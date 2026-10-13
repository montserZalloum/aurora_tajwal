#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
. "$SCRIPT_DIR/qa-env.sh" tajwal_qa_gx_b1
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
stop_one() {
  local kind="$1" listen_port="$2" pid_file="$3"
  [[ -s "$pid_file" ]] || return 0
  local pid listener
  pid="$(tr -d '[:space:]' < "$pid_file")"
  listener="$(port_pids "$listen_port")"
  if [[ -z "$listener" ]]; then rm -f "$pid_file"; return 0; fi
  [[ "$listener" == "$pid" ]] || { echo "Stop refused: port $listen_port is owned by another process." >&2; return 1; }
  python3 - "$pid" "$listen_port" "$kind" "$EXPECTED_DB" "$WORKTREE" <<'PYOWN'
import re, subprocess, sys
from urllib.parse import urlsplit, unquote
pid, port, kind, expected, worktree = sys.argv[1:]
r = subprocess.run(['ps','eww','-p',pid,'-o','command='],capture_output=True,text=True)
s = r.stdout
m = re.search(r'(?:^|\s)DATABASE_URL=(postgres(?:ql)?://[^\s]+)',s)
database = unquote(urlsplit(m.group(1)).path.lstrip('/').split('/',1)[0]) if m else ''
port_name = 'PORT' if kind == 'api' else 'QA_APP_PORT'
if r.returncode or database != expected or ('TAJWAL_E2E_WORKTREE='+worktree) not in s or not re.search(r'(?:^|\s)'+port_name+r'='+re.escape(port)+r'(?:\s|$)',s):
    raise SystemExit('Stop refused: process environment does not prove QB1 ownership.')
PYOWN
  kill -TERM "$pid"
  for _ in $(seq 1 30); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 1
  done
  if kill -0 "$pid" 2>/dev/null; then kill -KILL "$pid"; fi
  rm -f "$pid_file"
}
stop_one app 4621 "$QA_APP_PID_FILE"
stop_one api 3621 "$QA_API_PID_FILE"
if [[ -n "$(port_pids 3621)" || -n "$(port_pids 4621)" ]]; then
  echo 'Stop failed: a QB1 lane port remains occupied.' >&2
  exit 1
fi
printf 'Stopped QB1 stack; ports 3621 and 4621 are clear.\n'

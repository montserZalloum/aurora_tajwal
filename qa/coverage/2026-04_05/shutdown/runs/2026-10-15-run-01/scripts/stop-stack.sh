#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u || true; }
stop_one() {
  local kind="$1" port="$2" pid_file="$3"
  [[ -s "$pid_file" ]] || return 0
  local pid listener
  pid="$(tr -d '[:space:]' < "$pid_file")"
  listener="$(port_pids "$port")"
  if [[ -z "$listener" ]]; then rm -f "$pid_file"; return 0; fi
  [[ "$listener" == "$pid" ]] || { echo "SHUT0405 April–May 2026 stop refused: port $port is owned by another process." >&2; return 1; }
  python3 - "$pid" "$port" "$kind" "$EXPECTED_DB" "$WORKTREE" <<'PY'
import re, subprocess, sys
from urllib.parse import urlsplit, unquote
pid, port, kind, expected, worktree = sys.argv[1:]
result = subprocess.run(['ps','eww','-p',pid,'-o','command='], capture_output=True, text=True)
command = result.stdout
match = re.search(r'(?:^|\s)DATABASE_URL=(postgres(?:ql)?://[^\s]+)', command)
database = unquote(urlsplit(match.group(1)).path.lstrip('/').split('/',1)[0]) if match else ''
port_name = 'PORT' if kind == 'api' else 'QA_APP_PORT'
if result.returncode or database != expected or ('TAJWAL_E2E_WORKTREE='+worktree) not in command or not re.search(r'(?:^|\s)'+port_name+r'='+re.escape(port)+r'(?:\s|$)', command):
    raise SystemExit('SHUT0405 April–May 2026 stop refused: process environment does not prove ownership.')
PY
  kill -TERM "$pid"
  for _ in $(seq 1 30); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
  if kill -0 "$pid" 2>/dev/null; then kill -KILL "$pid"; fi
  rm -f "$pid_file"
}
stop_one app "$SHUT_APP_PORT" "$SHUT_APP_PID_FILE"
stop_one api "$SHUT_API_PORT" "$SHUT_API_PID_FILE"
if [[ -n "$(port_pids "$SHUT_API_PORT")" || -n "$(port_pids "$SHUT_APP_PORT")" ]]; then
  echo 'SHUT0405 April–May 2026 stop failed: a dedicated port remains occupied.' >&2
  exit 1
fi
printf 'Stopped SHUT0405 April–May 2026 stack; ports 3650 and 4823 are clear.\n'

#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01"
action="${1:-all}"
if [[ "$action" != all && "$action" != api && "$action" != app ]]; then echo 'Usage: stop-stack.sh [all|api|app]' >&2; exit 2; fi
listener() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u || true; }
stop_one() {
  local label="$1" port="$2" pid_file="$3"
  [[ -s "$pid_file" ]] || { echo "$label stop refused: PID file missing" >&2; return 1; }
  local pid; pid="$(tr -d '[:space:]' <"$pid_file")"
  [[ "$(listener "$port")" == "$pid" ]] || { echo "$label stop refused: recorded PID does not uniquely own port $port" >&2; return 1; }
  kill "$pid"
  for _ in {1..10}; do
    if ! kill -0 "$pid" 2>/dev/null; then rm -f "$pid_file"; return 0; fi
    sleep 1
  done
  echo "$label stop timeout for recorded PID" >&2; return 1
}
if [[ "$action" == all || "$action" == api ]]; then stop_one API 3700 "$RUN_DIR/data/api.pid"; fi
if [[ "$action" == all || "$action" == app ]]; then stop_one app 4873 "$RUN_DIR/data/app.pid"; fi

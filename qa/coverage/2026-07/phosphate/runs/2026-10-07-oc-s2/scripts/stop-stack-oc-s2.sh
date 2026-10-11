#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-07-oc-s2"
. "$RUN_DIR/scripts/qa-env-oc-s2.sh"
stop_one() {
  local mode="$1" port="$2" pidfile="$3" expected pid listeners command
  [[ -f "$pidfile" ]] || { echo "No recorded $mode PID"; return 0; }
  pid="$(cat "$pidfile")"
  listeners="$(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN || true)"
  [[ "$listeners" == "$pid" ]] || { echo "Refusing to stop $mode: port owner does not match recorded PID" >&2; return 1; }
  command="$(ps -p "$pid" -o command=)"
  if [[ "$mode" == api ]]; then
    expected="api/dist/src/main.js"
    [[ "$command" == *"$expected"* && "$command" == *"$WORKTREE"* ]] || { echo "Refusing to stop $mode: PID is not the oc-s2 process" >&2; return 1; }
  else
    expected="serve-app-oc-s2.mjs"
    [[ "$command" == *"$expected"* && "$command" == *"$RUN_DIR"* ]] || { echo "Refusing to stop $mode: PID is not the oc-s2 process" >&2; return 1; }
  fi
  kill -TERM "$pid"
  for attempt in $(seq 1 40); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.25
  done
  if kill -0 "$pid" 2>/dev/null; then echo "Timed out stopping $mode PID $pid" >&2; return 1; fi
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then echo "Port $port remains in use after stopping $mode" >&2; return 1; fi
  rm -f "$pidfile"
  echo "Stopped $mode; port $port clear"
}
stop_one app 4703 "$QA_APP_PID_FILE"
stop_one api 3530 "$QA_API_PID_FILE"

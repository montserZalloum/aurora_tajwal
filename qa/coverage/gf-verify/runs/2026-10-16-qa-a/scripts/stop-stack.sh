#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
[[ $# == 1 ]] || { echo 'usage: stop-stack.sh <tajwal_qa_gfva_target>' >&2; exit 2; }
. "$SCRIPT_DIR/qa-env.sh" "$1"

stop_owned() {
  local pid_file="$1" expected_fragment="$2" pid command
  [[ -f "$pid_file" ]] || return 0
  pid="$(cat "$pid_file")"
  [[ "$pid" =~ ^[0-9]+$ ]] || { echo "Invalid owned PID file: $pid_file" >&2; exit 1; }
  if kill -0 "$pid" 2>/dev/null; then
    command="$(ps -p "$pid" -o command= | tr -d '\r')"
    [[ "$command" == *"$expected_fragment"* ]] || { echo "Refusing to stop PID $pid; command does not match the owned GF verify A process." >&2; exit 1; }
    kill -TERM "$pid"
    for _ in $(seq 1 80); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.25
    done
    if kill -0 "$pid" 2>/dev/null; then kill -KILL "$pid"; fi
  fi
  rm -f "$pid_file"
}

stop_owned "$GFVA_APP_PID_FILE" "$SCRIPT_DIR/serve-app.mjs"
stop_owned "$GFVA_API_PID_FILE" "$WORKTREE/api/dist/src/main.js"
if [[ -n "$(lsof -nP -t -iTCP:"$GFVA_API_PORT" -sTCP:LISTEN 2>/dev/null || true)" || -n "$(lsof -nP -t -iTCP:"$GFVA_APP_PORT" -sTCP:LISTEN 2>/dev/null || true)" ]]; then
  echo 'GF verify A stop check found a listener on a lane port; ownership was not established, so it was left running.' >&2
  exit 1
fi
printf 'STACK STOP PASS database=%s api_port=%s app_port=%s\n' "$EXPECTED_DB" "$GFVA_API_PORT" "$GFVA_APP_PORT"

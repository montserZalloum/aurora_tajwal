#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET_DB="${1:-}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET_DB"

stop_owned_process() {
  local pid_file="$1"
  local expected_command="$2"
  local process_name="$3"
  [[ -f "$pid_file" ]] || return 0
  local pid
  pid="$(<"$pid_file")"
  [[ "$pid" =~ ^[0-9]+$ ]] || { echo "Refusing to stop $process_name: invalid pid file." >&2; return 1; }
  local command_line
  command_line="$(rtk ps -p "$pid" -o command= 2>/dev/null || true)"
  if [[ -z "$command_line" ]]; then
    rtk rm -f "$pid_file"
    return 0
  fi
  [[ "$command_line" == *"$expected_command"* ]] || { echo "Refusing to stop pid $pid: process does not match this lane's $process_name." >&2; return 1; }
  rtk proxy kill -TERM "$pid"
  local stopped=0
  for attempt in {1..30}; do
    if ! rtk proxy kill -0 "$pid" 2>/dev/null; then stopped=1; break; fi
    rtk proxy sleep 1
  done
  [[ "$stopped" == 1 ]] || { echo "$process_name pid $pid did not stop; no other process was touched." >&2; return 1; }
  rtk rm -f "$pid_file"
}

stop_owned_process "$GDV1_API_PID_FILE" "$WORKTREE/api/dist/src/main.js" 'API'
stop_owned_process "$GDV1_APP_PID_FILE" "$SCRIPT_DIR/serve-app.mjs" 'app'
printf 'STACK STOPPED database=%s\n' "$TARGET_DB"

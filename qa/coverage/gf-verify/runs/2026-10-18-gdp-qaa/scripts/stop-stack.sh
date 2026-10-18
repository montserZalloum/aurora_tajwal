#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET_DB="${1:-}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET_DB"

stop_owned() {
  local pid_file="$1" expected="$2" pid command_line
  [[ -r "$pid_file" ]] || return 0
  pid="$(<"$pid_file")"
  [[ "$pid" =~ ^[0-9]+$ ]] || { echo 'Refusing invalid lane PID file.' >&2; return 1; }
  if kill -0 "$pid" 2>/dev/null; then
    command_line="$(ps -p "$pid" -o command=)"
    [[ "$command_line" == *"$expected"* ]] || { echo 'Refusing to stop a PID not owned by this GDP QA lane.' >&2; return 1; }
    kill -TERM "$pid"
    for _ in $(seq 1 30); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 1
    done
    kill -0 "$pid" 2>/dev/null && { echo 'Lane process did not stop after SIGTERM.' >&2; return 1; }
  fi
  rm -f "$pid_file"
}

stop_owned "$GDPA_API_PID_FILE" "$WORKTREE/api/dist/src/main.js"
stop_owned "$GDPA_APP_PID_FILE" "$SCRIPT_DIR/serve-app.mjs"
printf 'STOP PASS database=%s\n' "$TARGET_DB"

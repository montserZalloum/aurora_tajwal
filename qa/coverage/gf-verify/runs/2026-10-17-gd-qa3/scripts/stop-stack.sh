#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-${QA_EXPECTED_DB:-tajwal_qa_gdv3_attfirst}}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"

stop_owned() {
  local file="$1" expected="$2" pid command
  [[ -f "$file" ]] || return 0
  pid="$(cat "$file")"
  [[ "$pid" =~ ^[0-9]+$ ]] || { echo 'Refused invalid saved process id.' >&2; exit 1; }
  if ! kill -0 "$pid" 2>/dev/null; then rm -f "$file"; return 0; fi
  command="$(ps -p "$pid" -o command= 2>/dev/null || true)"
  [[ "$command" == *"$expected"* ]] || { echo 'Refused to stop a process whose command does not match this run.' >&2; exit 1; }
  kill -TERM "$pid"
  for _ in $(seq 1 20); do
    kill -0 "$pid" 2>/dev/null || { rm -f "$file"; return 0; }
    sleep 1
  done
  kill -0 "$pid" 2>/dev/null && { echo 'Owned QA process did not stop after SIGTERM.' >&2; exit 1; }
  rm -f "$file"
}

stop_owned "$GDQA3_API_PID_FILE" "$WORKTREE/api/dist/src/main.js"
stop_owned "$GDQA3_APP_PID_FILE" "$SCRIPT_DIR/serve-app.mjs"
printf 'STACK STOPPED database=%s\n' "$TARGET"

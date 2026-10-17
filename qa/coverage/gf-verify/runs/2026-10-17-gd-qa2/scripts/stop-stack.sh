#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
. "$SCRIPT_DIR/qa-env.sh" "${1:-tajwal_qa_gdv2_shut}"
for spec in "$GDV2_API_PID_FILE:api/dist/src/main.js" "$GDV2_APP_PID_FILE:scripts/serve-app.mjs"; do
  pid_file="${spec%%:*}" expected="${spec#*:}"
  [[ -f "$pid_file" ]] || continue
  owned_pid="$(cat "$pid_file")"
  command_line="$(ps -p "$owned_pid" -o command= 2>/dev/null || true)"
  if [[ "$command_line" == *"$expected"* ]]; then kill -TERM "$owned_pid"; fi
  rm -f "$pid_file"
done
for _ in $(seq 1 20); do
  api_listeners="$(lsof -nP -t -iTCP:3752 -sTCP:LISTEN 2>/dev/null || true)"
  app_listeners="$(lsof -nP -t -iTCP:4952 -sTCP:LISTEN 2>/dev/null || true)"
  [[ -z "$api_listeners" && -z "$app_listeners" ]] && { echo 'QA2 stack stopped.'; exit 0; }
  sleep 1
done
echo 'QA2 stack stop timed out; inspect only the recorded owned PIDs and logs.' >&2
exit 1

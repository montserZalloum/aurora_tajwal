#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
. "$SCRIPT_DIR/qa-env.sh" "${1:-tajwal_qa_gdpc_g88_june_carry}"
for spec in "$GDPQAC_API_PID_FILE:api/dist/src/main.js" "$GDPQAC_APP_PID_FILE:scripts/serve-app.mjs"; do
  pid_file="${spec%%:*}"
  expected="${spec#*:}"
  [[ -f "$pid_file" ]] || continue
  owned_pid="$(rtk cat "$pid_file")"
  command_line="$(rtk ps -p "$owned_pid" -o command= 2>/dev/null || true)"
  if [[ "$command_line" == *"$expected"* ]]; then kill -TERM "$owned_pid"; fi
  rtk rm -f "$pid_file"
done
for ((attempt=1; attempt<=20; attempt++)); do
  api_listeners="$(rtk lsof -nP -t -iTCP:3763 -sTCP:LISTEN 2>/dev/null || true)"
  app_listeners="$(rtk lsof -nP -t -iTCP:4963 -sTCP:LISTEN 2>/dev/null || true)"
  [[ -z "$api_listeners" && -z "$app_listeners" ]] && { echo 'GDP-QAC stack stopped.'; exit 0; }
  rtk sleep 1
done
echo 'GDP-QAC stack stop timed out; inspect only the recorded owned PIDs and logs.' >&2
exit 1

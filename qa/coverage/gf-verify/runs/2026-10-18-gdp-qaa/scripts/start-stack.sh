#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET_DB="${1:-}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET_DB"
"$SCRIPT_DIR/guard-db.sh"

port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ -n "$(port_pids "$QA_API_PORT")" || -n "$(port_pids "$QA_APP_PORT")" ]]; then
  echo 'GDP QA lane A stack refused: an assigned port is already in use.' >&2
  exit 1
fi
[[ -s "$WORKTREE/api/dist/src/main.js" && -s "$WORKTREE/app/dist/index.html" ]] || { echo 'Build outputs are missing; run bootstrap-stack.sh first.' >&2; exit 1; }

nohup env PGAPPNAME=qa-gdp-qaa-api PORT=3761 node "$WORKTREE/api/dist/src/main.js" >"$RUN_DIR/logs/api-3761.log" 2>&1 &
api_pid=$!
nohup env QA_APP_PORT=4961 QA_API_PORT=3761 TAJWAL_E2E_WORKTREE="$WORKTREE" node "$SCRIPT_DIR/serve-app.mjs" >"$RUN_DIR/logs/app-4961.log" 2>&1 &
app_pid=$!
printf '%s\n' "$api_pid" > "$GDPA_API_PID_FILE"
printf '%s\n' "$app_pid" > "$GDPA_APP_PID_FILE"

for _ in $(seq 1 90); do
  api_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' 'http://127.0.0.1:3761/api/health' 2>/dev/null || true)"
  app_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' 'http://127.0.0.1:4961/' 2>/dev/null || true)"
  if [[ "$api_status" =~ ^2[0-9][0-9]$ && "$app_status" =~ ^2[0-9][0-9]$ ]]; then
    printf 'STACK PASS database=%s api=3761 app=4961\n' "$TARGET_DB"
    wait "$api_pid" "$app_pid"
    echo 'GDP QA stack stopped.' >&2
    exit 0
  fi
  kill -0 "$api_pid" 2>/dev/null || { echo 'GDP QA API exited during startup; inspect logs/api-3761.log.' >&2; exit 1; }
  kill -0 "$app_pid" 2>/dev/null || { echo 'GDP QA app exited during startup; inspect logs/app-4961.log.' >&2; exit 1; }
  sleep 1
done
echo 'GDP QA stack health check timed out; inspect lane logs.' >&2
exit 1

#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET_DB="${1:-}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET_DB"
bash "$SCRIPT_DIR/guard-db.sh"

port_pids() { rtk lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | rtk sort -u; }
[[ -z "$(port_pids "$QA1_API_PORT")" ]] || { echo "API port $QA1_API_PORT is already in use; refusing to start." >&2; exit 1; }
[[ -z "$(port_pids "$QA1_APP_PORT")" ]] || { echo "App port $QA1_APP_PORT is already in use; refusing to start." >&2; exit 1; }
[[ -s "$WORKTREE/api/dist/src/main.js" ]] || { echo 'Built API entrypoint is missing; run the lane bootstrap first.' >&2; exit 1; }
[[ -s "$WORKTREE/app/dist/index.html" ]] || { echo 'Built app entrypoint is missing.' >&2; exit 1; }

mkdir -p "$RUN_DIR/logs"
rtk env DATABASE_URL="$DATABASE_URL" PGDATABASE="$TARGET_DB" PGAPPNAME="gdv1-api-${TARGET_DB}" \
  QA_EXPECTED_DB="$TARGET_DB" TAJWAL_E2E_EXPECTED_DB="$TARGET_DB" \
  TAJWAL_E2E_WORKTREE="$WORKTREE" TAJWAL_E2E_API_PORT="$QA1_API_PORT" TAJWAL_E2E_APP_PORT="$QA1_APP_PORT" \
  QA_API_PORT="$QA1_API_PORT" QA_APP_PORT="$QA1_APP_PORT" PORT=3751 \
  nohup node "$WORKTREE/api/dist/src/main.js" >"$RUN_DIR/logs/api-${TARGET_DB}.log" 2>&1 < /dev/null &

rtk env TAJWAL_E2E_WORKTREE="$WORKTREE" QA_API_PORT="$QA1_API_PORT" QA_APP_PORT="$QA1_APP_PORT" \
  nohup node "$SCRIPT_DIR/serve-app.mjs" >"$RUN_DIR/logs/app-${TARGET_DB}.log" 2>&1 < /dev/null &

api_ready=0
for attempt in $(rtk seq 1 60); do
  if rtk curl -sS --max-time 2 "http://127.0.0.1:${QA1_API_PORT}/" >/dev/null 2>&1; then api_ready=1; break; fi
  rtk proxy sleep 1
done
[[ "$api_ready" == 1 ]] || { echo 'API did not become ready; inspect the lane API log.' >&2; exit 1; }
app_ready=0
for attempt in $(rtk seq 1 30); do
  if rtk curl -fsS --max-time 2 "http://127.0.0.1:${QA1_APP_PORT}/" >/dev/null 2>&1; then app_ready=1; break; fi
  rtk proxy sleep 1
done
[[ "$app_ready" == 1 ]] || { echo 'App did not become ready; inspect the lane app log.' >&2; exit 1; }

record_listener_pid() {
  local listener_port="$1"
  local expected_command="$2"
  local pid_file="$3"
  local listener_pid
  listener_pid="$(rtk lsof -nP -t -iTCP:"$listener_port" -sTCP:LISTEN 2>/dev/null | rtk sort -u)"
  [[ "$listener_pid" =~ ^[0-9]+$ ]] || { echo "Expected one owned listener on $listener_port; refusing to record an ambiguous PID." >&2; exit 1; }
  local command_line
  command_line="$(rtk ps -p "$listener_pid" -o command= 2>/dev/null || true)"
  [[ "$command_line" == *"$expected_command"* ]] || { echo "Listener on $listener_port does not match this lane's expected process." >&2; exit 1; }
  printf '%s\n' "$listener_pid" > "$pid_file"
}

record_listener_pid "$QA1_API_PORT" "$WORKTREE/api/dist/src/main.js" "$GDV1_API_PID_FILE"
record_listener_pid "$QA1_APP_PORT" "$SCRIPT_DIR/serve-app.mjs" "$GDV1_APP_PID_FILE"

printf 'STACK PASS database=%s api=%s app=%s\n' "$TARGET_DB" "$QA1_API_PORT" "$QA1_APP_PORT"

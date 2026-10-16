#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
bash "$SCRIPT_DIR/guard-db.sh" "$TARGET"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u || true; }
if [[ -n "$(port_pids "$API_PORT")" || -n "$(port_pids "$APP_PORT")" ]]; then
  echo 'GF QA lane B stack start refused: one of its dedicated ports is already in use.' >&2
  exit 1
fi
mkdir -p "$RUN_DIR/logs"
cd "$WORKTREE"
pnpm -C api build >"$RUN_DIR/logs/api-build.log" 2>&1
pnpm -C app exec vite build >"$RUN_DIR/logs/app-build.log" 2>&1
API_LOG="$RUN_DIR/logs/api-${TARGET}-3742.log"
APP_LOG="$RUN_DIR/logs/app-${TARGET}-4942.log"
nohup env PORT="$API_PORT" PGAPPNAME=qa-gfvb-api TAJWAL_E2E_WORKTREE="$WORKTREE" node "$WORKTREE/api/dist/src/main.js" >"$API_LOG" 2>&1 &
api_pid=$!
nohup env QA_APP_PORT="$APP_PORT" QA_API_PORT="$API_PORT" TAJWAL_E2E_WORKTREE="$WORKTREE" node "$SCRIPT_DIR/serve-app.mjs" >"$APP_LOG" 2>&1 &
app_pid=$!
printf '%s\n' "$api_pid" > "$GFVB_API_PID_FILE"
printf '%s\n' "$app_pid" > "$GFVB_APP_PID_FILE"
for _ in $(seq 1 90); do
  api_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${API_PORT}/api/health" || true)"
  app_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${APP_PORT}/api/health" || true)"
  if [[ "$api_status" =~ ^2[0-9][0-9]$ && "$app_status" =~ ^2[0-9][0-9]$ ]]; then
    bash "$SCRIPT_DIR/guard-db.sh" "$TARGET" --api-app
    printf 'Started GF QA lane B stack: API :%s, app :%s, database %s.\n' "$API_PORT" "$APP_PORT" "$TARGET"
    exit 0
  fi
  kill -0 "$api_pid" 2>/dev/null || { echo "GF QA lane B API exited early; inspect $API_LOG." >&2; bash "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true; exit 1; }
  kill -0 "$app_pid" 2>/dev/null || { echo "GF QA lane B app exited early; inspect $APP_LOG." >&2; bash "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true; exit 1; }
  sleep 1
done
echo 'GF QA lane B stack health check timed out.' >&2
bash "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true
exit 1

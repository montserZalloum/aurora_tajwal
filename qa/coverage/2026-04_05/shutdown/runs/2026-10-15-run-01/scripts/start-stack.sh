#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
bash "$SCRIPT_DIR/guard-db.sh"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ -n "$(port_pids "$SHUT_API_PORT")" || -n "$(port_pids "$SHUT_APP_PORT")" ]]; then
  echo 'SHUT0405 April–May 2026 stack start refused: API port 3650 or app port 4823 is occupied.' >&2
  exit 1
fi
mkdir -p "$RUN_DIR/logs"
cd "$WORKTREE"
pnpm -C api build >"$RUN_DIR/logs/api-build.log" 2>&1
pnpm -C app exec vite build >"$RUN_DIR/logs/app-build.log" 2>&1
API_LOG="$RUN_DIR/logs/api-${TARGET}-3650.log"
APP_LOG="$RUN_DIR/logs/app-${TARGET}-4823.log"
PGAPPNAME=qa-shut0405-api PORT="$SHUT_API_PORT" nohup node "$WORKTREE/api/dist/src/main.js" >"$API_LOG" 2>&1 &
api_pid=$!
QA_APP_PORT="$SHUT_APP_PORT" QA_API_PORT="$SHUT_API_PORT" nohup node "$SCRIPT_DIR/serve-app.mjs" >"$APP_LOG" 2>&1 &
app_pid=$!
printf '%s\n' "$api_pid" > "$SHUT_API_PID_FILE"
printf '%s\n' "$app_pid" > "$SHUT_APP_PID_FILE"
for _ in $(seq 1 90); do
  api_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${SHUT_API_PORT}/api/health" || true)"
  app_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${SHUT_APP_PORT}/api/health" || true)"
  if [[ "$api_status" =~ ^2[0-9][0-9]$ && "$app_status" =~ ^2[0-9][0-9]$ ]]; then
    bash "$SCRIPT_DIR/guard-db.sh" --api --app
    listen_line="$(rg -n -i '3650|listen' "$API_LOG" | tail -n 3 || true)"
    [[ "$listen_line" == *3650* ]] || { echo "SHUT0405 April–May 2026 API log does not confirm port 3650; inspect $API_LOG." >&2; exit 1; }
    printf '%s\n' "$listen_line"
    printf 'Started SHUT0405 April–May 2026 isolated stack: API :%s, app :%s, configured database %s.\n' "$SHUT_API_PORT" "$SHUT_APP_PORT" "$TARGET"
    exit 0
  fi
  kill -0 "$api_pid" 2>/dev/null || { echo "SHUT0405 April–May 2026 API exited before health check; inspect $API_LOG." >&2; bash "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true; exit 1; }
  kill -0 "$app_pid" 2>/dev/null || { echo "SHUT0405 April–May 2026 app exited before health check; inspect $APP_LOG." >&2; bash "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true; exit 1; }
  sleep 1
done
echo 'SHUT0405 April–May 2026 stack health check timed out; inspect logs.' >&2
bash "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true
exit 1

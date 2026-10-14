#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
bash "$SCRIPT_DIR/guard-db.sh"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ -n "$(port_pids "$GAS05_API_PORT")" || -n "$(port_pids "$GAS05_APP_PORT")" ]]; then
  echo 'GAS May 2026 stack start refused: API port 3620 or app port 4793 is occupied.' >&2
  exit 1
fi
mkdir -p "$RUN_DIR/logs"
cd "$WORKTREE"
pnpm -C api build >"$RUN_DIR/logs/api-build.log" 2>&1
pnpm -C app exec vite build >"$RUN_DIR/logs/app-build.log" 2>&1
PGAPPNAME=qa-gas05-api PORT="$GAS05_API_PORT" nohup node "$WORKTREE/api/dist/src/main.js" >"$RUN_DIR/logs/api-3620.log" 2>&1 &
api_pid=$!
QA_APP_PORT="$GAS05_APP_PORT" QA_API_PORT="$GAS05_API_PORT" nohup node "$SCRIPT_DIR/serve-app.mjs" >"$RUN_DIR/logs/app-4793.log" 2>&1 &
app_pid=$!
printf '%s\n' "$api_pid" > "$GAS05_API_PID_FILE"
printf '%s\n' "$app_pid" > "$GAS05_APP_PID_FILE"
for _ in $(seq 1 90); do
  api_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${GAS05_API_PORT}/api/health" || true)"
  app_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${GAS05_APP_PORT}/api/health" || true)"
  if [[ "$api_status" =~ ^2[0-9][0-9]$ && "$app_status" =~ ^2[0-9][0-9]$ ]]; then
    bash "$SCRIPT_DIR/guard-db.sh" --api --app
    listen_line="$(rg -n -i '3620|listen' "$RUN_DIR/logs/api-3620.log" | tail -n 3 || true)"
    [[ "$listen_line" == *3620* ]] || { echo 'GAS May 2026 API log does not confirm port 3620; inspect logs/api-3620.log.' >&2; exit 1; }
    printf '%s\n' "$listen_line"
    printf 'Started GAS May 2026 isolated stack: API :%s, app :%s, configured database %s.\n' "$GAS05_API_PORT" "$GAS05_APP_PORT" "$TARGET"
    exit 0
  fi
  kill -0 "$api_pid" 2>/dev/null || { echo 'GAS May 2026 API exited before health check; inspect api-3620.log.' >&2; bash "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true; exit 1; }
  kill -0 "$app_pid" 2>/dev/null || { echo 'GAS May 2026 app exited before health check; inspect app-4793.log.' >&2; bash "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true; exit 1; }
  sleep 1
done
echo 'GAS May 2026 stack health check timed out; inspect logs.' >&2
bash "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true
exit 1

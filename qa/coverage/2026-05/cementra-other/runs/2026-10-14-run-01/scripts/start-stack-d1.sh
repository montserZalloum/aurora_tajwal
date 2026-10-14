#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-}"
. "$SCRIPT_DIR/qa-env-d1.sh" "$TARGET"
[[ "$TARGET" == 'tajwal_qa_cemo05_202605_snap_world' ]] || { echo 'CEMO05 stage1 start accepts only the immutable world snapshot.' >&2; exit 2; }
bash "$SCRIPT_DIR/guard-db-d1.sh"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ -n "$(port_pids "$CEMO05_API_PORT")" || -n "$(port_pids "$CEMO05_APP_PORT")" ]]; then
  echo 'CEMO05 stage1 start refused: API 3610 or app 4783 is occupied.' >&2
  exit 1
fi
mkdir -p "$RUN_DIR/logs"
cd "$WORKTREE"
pnpm -C api build >"$RUN_DIR/logs/api-build.log" 2>&1
pnpm -C app exec vite build >"$RUN_DIR/logs/app-build.log" 2>&1
PGAPPNAME=qa-cemo05-api PORT="$CEMO05_API_PORT" nohup node "$WORKTREE/api/dist/src/main.js" >"$RUN_DIR/logs/api-3610.log" 2>&1 &
api_pid=$!
QA_APP_PORT="$CEMO05_APP_PORT" QA_API_PORT="$CEMO05_API_PORT" nohup node "$SCRIPT_DIR/serve-app.mjs" >"$RUN_DIR/logs/app-4783.log" 2>&1 &
app_pid=$!
printf '%s\n' "$api_pid" >"$CEMO05_API_PID_FILE"
printf '%s\n' "$app_pid" >"$CEMO05_APP_PID_FILE"
for _ in $(seq 1 90); do
  api_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${CEMO05_API_PORT}/api/health" || true)"
  app_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${CEMO05_APP_PORT}/api/health" || true)"
  if [[ "$api_status" =~ ^2[0-9][0-9]$ && "$app_status" =~ ^2[0-9][0-9]$ ]]; then
    bash "$SCRIPT_DIR/guard-db-d1.sh" --api --app
    listen_line="$(rg -n -i '3610|listen' "$RUN_DIR/logs/api-3610.log" | tail -n 3 || true)"
    [[ "$listen_line" == *3610* ]] || { echo 'CEMO05 stage1 API log does not confirm port 3610.' >&2; exit 1; }
    printf '%s\n' "$listen_line"
    printf 'Started CEMO05 stage1 stack for %s: API :3610, app :4783.\n' "$TARGET"
    exit 0
  fi
  kill -0 "$api_pid" 2>/dev/null || { echo 'CEMO05 stage1 API exited before health check.' >&2; bash "$SCRIPT_DIR/stop-stack-d1.sh" "$TARGET" || true; exit 1; }
  kill -0 "$app_pid" 2>/dev/null || { echo 'CEMO05 stage1 app exited before health check.' >&2; bash "$SCRIPT_DIR/stop-stack-d1.sh" "$TARGET" || true; exit 1; }
  sleep 1
done
echo 'CEMO05 stage1 stack health check timed out.' >&2
bash "$SCRIPT_DIR/stop-stack-d1.sh" "$TARGET" || true
exit 1

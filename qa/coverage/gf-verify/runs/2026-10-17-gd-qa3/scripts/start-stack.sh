#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
"$SCRIPT_DIR/guard-db.sh" "$TARGET"

port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ -n "$(port_pids 3753)" || -n "$(port_pids 4953)" ]]; then
  echo 'gd QA lane 3 stack refused: an assigned port is already in use.' >&2
  exit 1
fi

mkdir -p "$RUN_DIR/logs"
pnpm -C "$WORKTREE/api" build >"$RUN_DIR/logs/api-build.log" 2>&1
pnpm -C "$WORKTREE/app" exec vite build >"$RUN_DIR/logs/app-build.log" 2>&1
nohup env PGAPPNAME=qa-gdqa3-api PORT=3753 node "$WORKTREE/api/dist/src/main.js" >"$RUN_DIR/logs/api-3753.log" 2>&1 &
api_pid=$!
nohup env QA_APP_PORT=4953 QA_API_PORT=3753 TAJWAL_E2E_WORKTREE="$WORKTREE" node "$SCRIPT_DIR/serve-app.mjs" >"$RUN_DIR/logs/app-4953.log" 2>&1 &
app_pid=$!
printf '%s\n' "$api_pid" > "$GDQA3_API_PID_FILE"
printf '%s\n' "$app_pid" > "$GDQA3_APP_PID_FILE"
cleanup() {
  kill -TERM "$api_pid" "$app_pid" 2>/dev/null || true
  wait "$api_pid" "$app_pid" 2>/dev/null || true
  rm -f "$GDQA3_API_PID_FILE" "$GDQA3_APP_PID_FILE"
}
trap cleanup EXIT

for _ in $(seq 1 90); do
  api_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' 'http://127.0.0.1:3753/api/health' 2>/dev/null || true)"
  app_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' 'http://127.0.0.1:4953/' 2>/dev/null || true)"
  if [[ "$api_status" =~ ^2[0-9][0-9]$ && "$app_status" =~ ^2[0-9][0-9]$ ]]; then
    "$SCRIPT_DIR/guard-db.sh" "$TARGET" --api
    "$SCRIPT_DIR/guard-db.sh" "$TARGET" --app
    printf 'STACK PASS database=%s api=3753 app=4953\n' "$TARGET"
    wait "$api_pid"
    wait "$app_pid"
    echo 'gd QA stack processes exited after health check.' >&2
    exit 1
  fi
  kill -0 "$api_pid" 2>/dev/null || { echo 'gd QA API exited before health check; inspect logs/api-3753.log.' >&2; "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true; exit 1; }
  kill -0 "$app_pid" 2>/dev/null || { echo 'gd QA app exited before health check; inspect logs/app-4953.log.' >&2; "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true; exit 1; }
  sleep 1
done
echo 'gd QA stack health check timed out; inspect run logs.' >&2
"$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true
exit 1

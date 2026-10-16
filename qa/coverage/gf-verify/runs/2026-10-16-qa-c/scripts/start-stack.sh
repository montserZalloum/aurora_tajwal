#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
"$SCRIPT_DIR/guard-db.sh" "$TARGET"

port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ -n "$(port_pids 3743)" || -n "$(port_pids 4943)" ]]; then
  echo 'gf QA lane C stack refused: one of the assigned ports is already in use.' >&2
  exit 1
fi

mkdir -p "$RUN_DIR/logs"
pnpm -C "$WORKTREE/api" build >"$RUN_DIR/logs/api-build.log" 2>&1
pnpm -C "$WORKTREE/app" exec vite build >"$RUN_DIR/logs/app-build.log" 2>&1
PGAPPNAME=qa-gfvc-api PORT=3743 nohup node "$WORKTREE/api/dist/src/main.js" >"$RUN_DIR/logs/api-3743.log" 2>&1 &
api_pid=$!
QA_APP_PORT=4943 QA_API_PORT=3743 TAJWAL_E2E_WORKTREE="$WORKTREE" nohup node "$SCRIPT_DIR/serve-app.mjs" >"$RUN_DIR/logs/app-4943.log" 2>&1 &
app_pid=$!
printf '%s\n' "$api_pid" > "$GFVC_API_PID_FILE"
printf '%s\n' "$app_pid" > "$GFVC_APP_PID_FILE"

for _ in $(seq 1 90); do
  api_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' 'http://127.0.0.1:3743/api/health' || true)"
  app_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' 'http://127.0.0.1:4943/' || true)"
  if [[ "$api_status" =~ ^2[0-9][0-9]$ && "$app_status" =~ ^2[0-9][0-9]$ ]]; then
    "$SCRIPT_DIR/guard-db.sh" "$TARGET" --api
    printf 'STACK PASS database=%s api=3743 app=4943\n' "$TARGET"
    exit 0
  fi
  kill -0 "$api_pid" 2>/dev/null || { echo 'gf QA API exited before health check; inspect logs/api-3743.log.' >&2; "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true; exit 1; }
  kill -0 "$app_pid" 2>/dev/null || { echo 'gf QA app exited before health check; inspect logs/app-4943.log.' >&2; "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true; exit 1; }
  sleep 1
done
echo 'gf QA stack health check timed out; inspect run logs.' >&2
"$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true
exit 1

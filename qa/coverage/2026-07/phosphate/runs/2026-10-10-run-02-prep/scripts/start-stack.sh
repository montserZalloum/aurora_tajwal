#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(cd -- "$SCRIPT_DIR/../../../.." && pwd)"
TARGET="${1:-}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
"$SCRIPT_DIR/guard-db.sh"

port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ -n "$(port_pids 3560)" || -n "$(port_pids 4733)" ]]; then
  echo 'QA stack start refused: dedicated port 3560 or 4733 is already in use.' >&2
  exit 1
fi
mkdir -p "$RUN_DIR/logs"
cd "$WORKTREE"
rtk proxy pnpm -C api build >"$RUN_DIR/logs/api-build.log" 2>&1
rtk proxy pnpm -C app exec vite build >"$RUN_DIR/logs/app-build.log" 2>&1
PGAPPNAME=qa-phos-run02-api PORT=3560 nohup node "$WORKTREE/api/dist/src/main.js" >"$RUN_DIR/logs/api-3560.log" 2>&1 &
api_pid=$!
QA_APP_PORT=4733 QA_API_PORT=3560 nohup node "$SCRIPT_DIR/serve-app.mjs" >"$RUN_DIR/logs/app-4733.log" 2>&1 &
app_pid=$!
printf '%s\n' "$api_pid" > "$QA_API_PID_FILE"
printf '%s\n' "$app_pid" > "$QA_APP_PID_FILE"
for _ in $(seq 1 90); do
  api_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:3560/api/health || true)"
  app_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:4733/api/health || true)"
  if [[ "$api_status" =~ ^2[0-9][0-9]$ && "$app_status" =~ ^2[0-9][0-9]$ ]]; then
    "$SCRIPT_DIR/guard-db.sh" --api --app
    printf 'Started isolated stack: API :3560, app :4733 (database %s).\n' "$TARGET"
    exit 0
  fi
  kill -0 "$api_pid" 2>/dev/null || { echo 'QA API exited before health check; inspect api-3560.log.' >&2; "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true; exit 1; }
  kill -0 "$app_pid" 2>/dev/null || { echo 'QA app exited before health check; inspect app-4733.log.' >&2; "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true; exit 1; }
  sleep 1
done
echo 'QA stack health check timed out; inspect logs.' >&2
"$SCRIPT_DIR/stop-stack.sh" "$TARGET" || true
exit 1

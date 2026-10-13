#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(cd -- "$SCRIPT_DIR/../../../../../../.." && pwd)"
TARGET="${1:-}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
"$SCRIPT_DIR/guard-db.sh"
port_pids(){ lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
[[ -z "$(port_pids 3620)" && -z "$(port_pids 4620)" ]] || { echo 'Start refused: port 3620 or 4620 is occupied.' >&2; exit 1; }
mkdir -p "$RUN_DIR/logs"
cd "$WORKTREE"
rtk proxy pnpm -C api build >"$RUN_DIR/logs/api-build.log" 2>&1
rtk proxy pnpm -C app exec vite build >"$RUN_DIR/logs/app-build.log" 2>&1
PGAPPNAME=gx-qa-a-api PORT=3620 nohup node "$WORKTREE/api/dist/src/main.js" >"$RUN_DIR/logs/api-3620.log" 2>&1 & api_pid=$!
QA_APP_PORT=4620 QA_API_PORT=3620 nohup node "$SCRIPT_DIR/serve-app.mjs" >"$RUN_DIR/logs/app-4620.log" 2>&1 & app_pid=$!
printf '%s\n' "$api_pid" > "$QA_API_PID_FILE"
printf '%s\n' "$app_pid" > "$QA_APP_PID_FILE"
for _ in $(seq 1 90); do
  a="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:3620/api/health || true)"
  b="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:4620/api/health || true)"
  if [[ "$a" =~ ^2[0-9][0-9]$ && "$b" =~ ^2[0-9][0-9]$ ]]; then
    "$SCRIPT_DIR/guard-db.sh" --api
    "$SCRIPT_DIR/guard-db.sh" --app
    echo "Started gx-qa-a stack API :3620 app :4620 for $TARGET"
    exit 0
  fi
  kill -0 "$api_pid" 2>/dev/null || { echo 'Owned API exited; inspect api-3620.log' >&2; exit 1; }
  kill -0 "$app_pid" 2>/dev/null || { echo 'Owned app exited; inspect app-4620.log' >&2; exit 1; }
  sleep 1
done
echo 'Health check timed out; inspect lane logs.' >&2
exit 1

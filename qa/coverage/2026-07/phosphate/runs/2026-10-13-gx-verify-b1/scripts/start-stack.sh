#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(cd -- "$SCRIPT_DIR/../../../../../../.." && pwd)"
. "$SCRIPT_DIR/qa-env.sh" tajwal_qa_gx_b1
"$SCRIPT_DIR/guard-db.sh"

port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ -n "$(port_pids 3621)" || -n "$(port_pids 4621)" ]]; then
  echo 'QA stack start refused: lane ports 3621 or 4621 are occupied.' >&2
  exit 1
fi
mkdir -p "$RUN_DIR/logs"
cd "$WORKTREE"
rtk proxy pnpm -C api build >"$RUN_DIR/logs/api-build.log" 2>&1
rtk proxy pnpm -C app exec vite build >"$RUN_DIR/logs/app-build.log" 2>&1
env DATABASE_URL="$DATABASE_URL" PGAPPNAME=qa-gx-qb1-api QA_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_WORKTREE="$WORKTREE" QA_API_PORT=3621 QA_APP_PORT=4621 PORT=3621 nohup node "$WORKTREE/api/dist/src/main.js" >"$RUN_DIR/logs/api-3621.log" 2>&1 &
api_pid=$!
env TAJWAL_E2E_WORKTREE="$WORKTREE" QA_API_PORT=3621 QA_APP_PORT=4621 nohup node "$SCRIPT_DIR/serve-app.mjs" >"$RUN_DIR/logs/app-4621.log" 2>&1 &
app_pid=$!
printf '%s\n' "$api_pid" > "$QA_API_PID_FILE"
printf '%s\n' "$app_pid" > "$QA_APP_PID_FILE"
for _ in $(seq 1 90); do
  api_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:3621/api/health || true)"
  app_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:4621/api/health || true)"
  if [[ "$api_status" =~ ^2[0-9][0-9]$ && "$app_status" =~ ^2[0-9][0-9]$ ]]; then
    "$SCRIPT_DIR/guard-db.sh" --api --app
    printf 'Started isolated QB1 stack: API :3621, app :4621 (database %s).\n' "$EXPECTED_DB"
    exit 0
  fi
  kill -0 "$api_pid" 2>/dev/null || { echo 'QA API exited before health check; inspect api-3621.log.' >&2; "$SCRIPT_DIR/stop-stack.sh" || true; exit 1; }
  kill -0 "$app_pid" 2>/dev/null || { echo 'QA app exited before health check; inspect app-4621.log.' >&2; "$SCRIPT_DIR/stop-stack.sh" || true; exit 1; }
  sleep 1
done
echo 'QA stack health check timed out; inspect logs.' >&2
"$SCRIPT_DIR/stop-stack.sh" || true
exit 1

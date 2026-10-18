#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET="${1:-tajwal_qa_gdpc_g88_june_carry}"
[[ "$TARGET" == tajwal_qa_gdpc_g88_june_carry || "$TARGET" == tajwal_qa_gdpc_g88_june_carry_retry ]] || { echo 'GDP-QAC stack refused: target is not an explicitly assigned lane clone.' >&2; exit 1; }
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
rtk bash "$SCRIPT_DIR/guard-db.sh" "$TARGET"

rtk mkdir -p "$RUN_DIR/logs" "$RUN_DIR/sql" "$RUN_DIR/snapshots"
migration_head="$(rtk psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
[[ "$migration_head" == 1299 ]] || { echo "GDP-QAC database reached migration ${migration_head}; expected 1299." >&2; exit 1; }
rtk pnpm -C "$WORKTREE/api" build >"$RUN_DIR/logs/api-build.log" 2>&1
if [[ ! -s "$WORKTREE/app/dist/index.html" ]]; then
  rtk pnpm -C "$WORKTREE/app" build >"$RUN_DIR/logs/app-build.log" 2>&1
fi
[[ -s "$WORKTREE/app/dist/index.html" ]] || { echo 'GDP-QAC built app entrypoint is missing.' >&2; exit 1; }

for target_port in 3763 4963; do
  if [[ -n "$(rtk lsof -nP -t -iTCP:"$target_port" -sTCP:LISTEN 2>/dev/null || true)" ]]; then
    echo "GDP-QAC assigned port ${target_port} is already in use." >&2
    exit 1
  fi
done

env PORT=3763 PGAPPNAME=gdp-qac-api nohup node "$WORKTREE/api/dist/src/main.js" >"$RUN_DIR/logs/api-3763.log" 2>&1 &
api_pid=$!
env QA_APP_PORT=4963 QA_API_PORT=3763 TAJWAL_E2E_WORKTREE="$WORKTREE" nohup node "$SCRIPT_DIR/serve-app.mjs" >"$RUN_DIR/logs/app-4963.log" 2>&1 &
app_pid=$!
printf '%s\n' "$api_pid" >"$SCRIPT_DIR/api-3763.pid"
printf '%s\n' "$app_pid" >"$SCRIPT_DIR/app-4963.pid"

for ((attempt=1; attempt<=90; attempt++)); do
  api_status="$(rtk curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:3763/api/health || true)"
  app_status="$(rtk curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:4963/ || true)"
  if [[ "$api_status" =~ ^2[0-9][0-9]$ && "$app_status" =~ ^2[0-9][0-9]$ ]]; then
    rtk bash "$SCRIPT_DIR/guard-db.sh" "$TARGET" --api
    printf 'GDP-QAC STACK PASS database=%s api=3763 app=4963\n' "$TARGET"
    exit 0
  fi
  kill -0 "$api_pid" 2>/dev/null || { echo 'GDP-QAC API exited; inspect the run log.' >&2; exit 1; }
  kill -0 "$app_pid" 2>/dev/null || { echo 'GDP-QAC app exited; inspect the run log.' >&2; exit 1; }
  sleep 1
done
echo 'GDP-QAC stack health timed out.' >&2
exit 1

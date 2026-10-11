#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01"
. "$RUN_DIR/scripts/qa-env.sh"
"$RUN_DIR/scripts/guard-db.sh"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ -n "$(port_pids 3500)" || -n "$(port_pids 4673)" ]]; then
  echo 'QA stack start refused: one of the dedicated ports is already in use.' >&2; exit 1
fi
mkdir -p "$RUN_DIR/logs"
cd "$WORKTREE"
cp "$RUN_DIR/scripts/nest-cli-swc-no-typecheck.json" "$WORKTREE/api/nest-cli.qa-no-typecheck.json"
if ! "$RUN_DIR/scripts/qa-run.sh" -- pnpm -C api exec nest build --config nest-cli.qa-no-typecheck.json >"$RUN_DIR/logs/api-build.log" 2>&1; then
  rm -f "$WORKTREE/api/nest-cli.qa-no-typecheck.json"
  echo 'QA API build failed; inspect api-build.log.' >&2
  exit 1
fi
rm -f "$WORKTREE/api/nest-cli.qa-no-typecheck.json"
"$RUN_DIR/scripts/qa-run.sh" -- pnpm -C app exec vite build >"$RUN_DIR/logs/app-build.log" 2>&1
PGAPPNAME=qa-api-3500 PORT=3500 nohup node "$WORKTREE/api/dist/src/main.js" >"$RUN_DIR/logs/api-3500.log" 2>&1 &
api_pid=$!
QA_APP_PORT=4673 nohup node "$RUN_DIR/scripts/serve-app.mjs" >"$RUN_DIR/logs/app-4673.log" 2>&1 &
app_pid=$!
printf '%s\n' "$api_pid" > "$QA_API_PID_FILE"
printf '%s\n' "$app_pid" > "$QA_APP_PID_FILE"
cleanup() {
  kill "$api_pid" "$app_pid" 2>/dev/null || true
  wait "$api_pid" "$app_pid" 2>/dev/null || true
  rm -f "$QA_API_PID_FILE" "$QA_APP_PID_FILE"
}
trap cleanup EXIT INT TERM
for _ in $(seq 1 60); do
  api_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:3500/api/health || true)"
  app_status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:4673/api/health || true)"
  if [[ "$api_status" =~ ^2[0-9][0-9]$ && "$app_status" =~ ^2[0-9][0-9]$ ]]; then break; fi
  kill -0 "$api_pid" 2>/dev/null || { echo 'QA API exited before health check; inspect api-3500.log.' >&2; exit 1; }
  kill -0 "$app_pid" 2>/dev/null || { echo 'QA app exited before health check; inspect app-4673.log.' >&2; exit 1; }
  sleep 1
done
"$RUN_DIR/scripts/guard-db.sh" --api --app
printf 'Started isolated stack: API :3500, app :4673 (worktree %s)\n' "$WORKTREE"
wait "$api_pid" "$app_pid"

#!/usr/bin/env bash
set -euo pipefail
DB=${1:?usage: start-stack.sh <database> <api-port> <app-port>}
API=${2:?}
APP=${3:?}
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
RUN_DIR=/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/fix-retest-2
WORKTREE=/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int
source "$SCRIPT_DIR/qa-env.sh" "$DB" "$API" "$APP"
for port in "$API" "$APP"; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then echo "Port $port is already in use; no process was stopped" >&2; exit 1; fi
done
api_pid_file="$RUN_DIR/data/${DB}-api.pid"
app_pid_file="$RUN_DIR/data/${DB}-app.pid"
API="$API" WORKTREE="$WORKTREE" API_LOG="/tmp/${DB}-api.log" API_PIDFILE="$api_pid_file" zsh -c 'nohup env PORT="$API" PGAPPNAME="qa-api-$API" NODE_ENV=production node "$WORKTREE/api/dist/src/main.js" >"$API_LOG" 2>&1 < /dev/null &!; print -r -- "$!" > "$API_PIDFILE"'
APP="$APP" API="$API" WORKTREE="$WORKTREE" APP_SCRIPT="$SCRIPT_DIR/serve-app.mjs" APP_LOG="/tmp/${DB}-app.log" APP_PIDFILE="$app_pid_file" zsh -c 'nohup env QA_APP_PORT="$APP" QA_API_PORT="$API" APP_DIST_ROOT="$WORKTREE/app/dist" node "$APP_SCRIPT" >"$APP_LOG" 2>&1 < /dev/null &!; print -r -- "$!" > "$APP_PIDFILE"'
chmod 600 "$api_pid_file" "$app_pid_file"
for attempt in $(seq 1 60); do
  api=$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' "http://localhost:$API/api/health" || true)
  app=$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' "http://localhost:$APP/api/health" || true)
  if [[ "$api" =~ ^2[0-9][0-9]$ && "$app" =~ ^2[0-9][0-9]$ ]]; then
    printf 'database=%s\napi_port=%s\napi_pid=%s\napi_health=%s\napp_port=%s\napp_pid=%s\napp_proxy_health=%s\nworktree=issues/qp1-fixes\n' "$DB" "$API" "$(cat "$api_pid_file")" "$api" "$APP" "$(cat "$app_pid_file")" "$app" > "$RUN_DIR/data/${DB}-stack.txt"
    chmod 600 "$RUN_DIR/data/${DB}-stack.txt"
    cat "$RUN_DIR/data/${DB}-stack.txt"
    exit 0
  fi
  sleep 1
done
echo 'Stack health failed; logs remain in /tmp for diagnosis.' >&2
exit 1

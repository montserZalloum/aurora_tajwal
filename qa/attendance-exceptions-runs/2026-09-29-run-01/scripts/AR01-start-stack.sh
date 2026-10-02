#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
RUN_DIR=/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01
WORKTREE=/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1
. "$SCRIPT_DIR/AR00-qa-env.sh"

if [[ -n "$(lsof -nP -t -iTCP:3600 -sTCP:LISTEN 2>/dev/null || true)" || -n "$(lsof -nP -t -iTCP:4773 -sTCP:LISTEN 2>/dev/null || true)" ]]; then
  echo "AR stack start stopped: port 3600 or 4773 is already in use; no process was stopped" >&2
  exit 1
fi

zsh -c 'cd /Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/api; nohup env PORT=3600 PGAPPNAME=qa-api-3600 NODE_ENV=production node /Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/api/dist/src/main.js > /tmp/tajwal-qa-amend-rt01-api.log 2>&1 < /dev/null &! p=$!; print -r -- "$p" > /Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/data/AR00-current-api.pid'
api_pid="$(tr -d '[:space:]' < "$RUN_DIR/data/AR00-current-api.pid")"
printf '%s\n' "$api_pid" > "$RUN_DIR/data/AR00-current-api.pid"
printf '%s\n' "$api_pid" > "$RUN_DIR/data/AR01-api.pid"
chmod 600 "$RUN_DIR/data/AR00-current-api.pid" "$RUN_DIR/data/AR01-api.pid"

zsh -c 'nohup env QA_APP_PORT=4773 APP_DIST_ROOT=/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/app/dist node /Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/scripts/AR01-serve-app.mjs > /tmp/tajwal-qa-amend-rt01-app.log 2>&1 < /dev/null &! p=$!; print -r -- "$p" > /Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/data/AR00-current-app.pid'
app_pid="$(tr -d '[:space:]' < "$RUN_DIR/data/AR00-current-app.pid")"
printf '%s\n' "$app_pid" > "$RUN_DIR/data/AR00-current-app.pid"
printf '%s\n' "$app_pid" > "$RUN_DIR/data/AR01-app.pid"
chmod 600 "$RUN_DIR/data/AR00-current-app.pid" "$RUN_DIR/data/AR01-app.pid"

sleep 8
api_status="$(curl -sS --max-time 3 -o /dev/null -w '%{http_code}' http://localhost:3600/api/health || true)"
app_status="$(curl -sS --max-time 3 -o /dev/null -w '%{http_code}' http://localhost:4773/api/health || true)"
if [[ ! "$api_status" =~ ^2[0-9][0-9]$ || ! "$app_status" =~ ^2[0-9][0-9]$ ]]; then
  echo "AR stack health failed; details remain in private /tmp logs" >&2
  exit 1
fi
"$SCRIPT_DIR/AR00-guard-db.sh" --api --app
printf 'database=tajwal_qa_amend_rt01\napi_port=3600\napi_pid=%s\napi_health=%s\napp_port=4773\napp_pid=%s\napp_proxy_health=%s\nworktree=e4e84ab0\n' "$api_pid" "$api_status" "$app_pid" "$app_status" > "$RUN_DIR/data/AR01-stack.txt"
chmod 600 "$RUN_DIR/data/AR01-stack.txt"
cat "$RUN_DIR/data/AR01-stack.txt"

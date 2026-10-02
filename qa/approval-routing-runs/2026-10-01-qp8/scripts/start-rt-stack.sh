#!/usr/bin/env bash
set -euo pipefail
[[ $# -eq 0 ]] || { echo 'Usage: start-rt-stack.sh' >&2; exit 2; }
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8"
HARNESS_DIR="/Users/montaser/projects/corex-customers/tajwal-qa-work/harness"
WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8"
mkdir -p "$HARNESS_DIR"
if lsof -nP -iTCP:3800 -iTCP:4873 -sTCP:LISTEN 2>/dev/null | rg -q ':(3800|4873) '; then
  echo 'QP8 ports 3800/4873 are already occupied; refusing to overwrite their PID files.' >&2
  exit 1
fi
screen -S qp8-api -X quit >/dev/null 2>&1 || true
screen -S qp8-app -X quit >/dev/null 2>&1 || true
rm -f "$HARNESS_DIR/api-3800.pid" "$HARNESS_DIR/app-4873.pid"
screen -dmS qp8-api bash -c "cd '$WORKTREE' && exec '$RUN_DIR/scripts/qa-run.sh' --api-start node api/dist/src/main.js >>'$HARNESS_DIR/api-3800.log' 2>&1"
ready=0
for _ in $(seq 1 60); do
  status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:3800/api/health || true)"
  if [[ "$status" =~ ^2[0-9][0-9]$ ]]; then ready=1; break; fi
  sleep 1
done
if (( ! ready )); then echo 'QP8 API failed to become healthy; see harness/api-3800.log' >&2; exit 1; fi
api_pid="$(lsof -nP -t -iTCP:3800 -sTCP:LISTEN | sort -u)"
[[ -n "$api_pid" ]] || { echo 'Cannot resolve QP8 API listener PID' >&2; exit 1; }
printf '%s\n' "$api_pid" >"$HARNESS_DIR/api-3800.pid"
bash "$RUN_DIR/scripts/qa-run.sh" --api true
screen -dmS qp8-app bash -c "cd '$WORKTREE' && exec '$RUN_DIR/scripts/qa-run.sh' node '$RUN_DIR/scripts/serve-app.mjs' >>'$HARNESS_DIR/app-4873.log' 2>&1"
ready=0
for _ in $(seq 1 60); do
  status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:4873/api/health || true)"
  if [[ "$status" =~ ^2[0-9][0-9]$ ]]; then ready=1; break; fi
  sleep 1
done
if (( ! ready )); then echo 'QP8 app failed to become healthy; see harness/app-4873.log' >&2; exit 1; fi
app_pid="$(lsof -nP -t -iTCP:4873 -sTCP:LISTEN | sort -u)"
[[ -n "$app_pid" ]] || { echo 'Cannot resolve QP8 app listener PID' >&2; exit 1; }
printf '%s\n' "$app_pid" >"$HARNESS_DIR/app-4873.pid"
bash "$RUN_DIR/scripts/qa-run.sh" --api --app true
printf 'QP8 stack ready: DB=tajwal_qa_e2e_qp8 API_PID=%s APP_PID=%s\n' "$api_pid" "$app_pid"

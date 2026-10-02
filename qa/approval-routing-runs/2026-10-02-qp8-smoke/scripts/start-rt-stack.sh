#!/usr/bin/env bash
set -euo pipefail
[[ $# -eq 0 ]] || { echo 'Usage: start-rt-stack.sh' >&2; exit 2; }
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-02-qp8-smoke"
HARNESS_DIR="/Users/montaser/projects/corex-customers/tajwal-qa-work/harness"
WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s"
mkdir -p "$HARNESS_DIR"
if lsof -nP -iTCP:3810 -iTCP:4883 -sTCP:LISTEN 2>/dev/null | rg -q ':(3810|4883) '; then
  echo 'QP8 ports 3810/4883 are already occupied; refusing to overwrite their PID files.' >&2
  exit 1
fi
screen -S qp8s-api -X quit >/dev/null 2>&1 || true
screen -S qp8s-app -X quit >/dev/null 2>&1 || true
rm -f "$HARNESS_DIR/api-3810.pid" "$HARNESS_DIR/app-4883.pid"
screen -dmS qp8s-api bash -c "cd '$WORKTREE' && exec '$RUN_DIR/scripts/qa-run.sh' --api-start node api/dist/src/main.js >>'$HARNESS_DIR/api-3810.log' 2>&1"
ready=0
for _ in $(seq 1 60); do
  status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:3810/api/health || true)"
  if [[ "$status" =~ ^2[0-9][0-9]$ ]]; then ready=1; break; fi
  sleep 1
done
if (( ! ready )); then echo 'QP8S API failed to become healthy; see harness/api-3810.log' >&2; exit 1; fi
api_pid="$(lsof -nP -t -iTCP:3810 -sTCP:LISTEN | sort -u)"
[[ -n "$api_pid" ]] || { echo 'Cannot resolve QP8S API listener PID' >&2; exit 1; }
printf '%s\n' "$api_pid" >"$HARNESS_DIR/api-3810.pid"
bash "$RUN_DIR/scripts/qa-run.sh" --api true
screen -dmS qp8s-app bash -c "cd '$WORKTREE' && exec '$RUN_DIR/scripts/qa-run.sh' node '$RUN_DIR/scripts/serve-app.mjs' >>'$HARNESS_DIR/app-4883.log' 2>&1"
ready=0
for _ in $(seq 1 60); do
  status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:4883/api/health || true)"
  if [[ "$status" =~ ^2[0-9][0-9]$ ]]; then ready=1; break; fi
  sleep 1
done
if (( ! ready )); then echo 'QP8S app failed to become healthy; see harness/app-4883.log' >&2; exit 1; fi
app_pid="$(lsof -nP -t -iTCP:4883 -sTCP:LISTEN | sort -u)"
[[ -n "$app_pid" ]] || { echo 'Cannot resolve QP8S app listener PID' >&2; exit 1; }
printf '%s\n' "$app_pid" >"$HARNESS_DIR/app-4883.pid"
bash "$RUN_DIR/scripts/qa-run.sh" --api --app true
printf 'QP8S stack ready: DB=tajwal_qa_e2e_qp8s API_PID=%s APP_PID=%s\n' "$api_pid" "$app_pid"

#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-02-qp8-smoke"
HARNESS_DIR="/Users/montaser/projects/corex-customers/tajwal-qa-work/harness"
WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s"
bash "$RUN_DIR/scripts/qa-run.sh" --api true
screen -S qp8s-api -X quit
for _ in $(seq 1 20); do
  lsof -nP -iTCP:3810 -sTCP:LISTEN >/dev/null 2>&1 || break
  sleep 0.25
done
lsof -nP -iTCP:3810 -sTCP:LISTEN >/dev/null 2>&1 && { echo 'QP8S API listener did not stop' >&2; exit 1; }
rm -f "$HARNESS_DIR/api-3810.pid"
screen -dmS qp8s-api bash -c "cd '$WORKTREE' && exec '$RUN_DIR/scripts/qa-run.sh' --api-start node api/dist/src/main.js >>'$HARNESS_DIR/api-3810.log' 2>&1"
ready=0
for _ in $(seq 1 60); do
  status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:3810/api/health || true)"
  if [[ "$status" =~ ^2[0-9][0-9]$ ]]; then ready=1; break; fi
  sleep 1
done
if (( ! ready )); then echo 'QP8S API restart failed; see harness/api-3810.log' >&2; exit 1; fi
api_pid="$(lsof -nP -t -iTCP:3810 -sTCP:LISTEN | sort -u)"
[[ -n "$api_pid" ]] || { echo 'Cannot resolve QP8S API listener PID' >&2; exit 1; }
printf '%s\n' "$api_pid" >"$HARNESS_DIR/api-3810.pid"
bash "$RUN_DIR/scripts/qa-run.sh" --api true
printf 'Restarted guarded QP8S API process %s on port 3810\n' "$api_pid"

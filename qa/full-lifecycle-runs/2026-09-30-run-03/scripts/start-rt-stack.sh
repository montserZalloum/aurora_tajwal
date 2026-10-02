#!/usr/bin/env bash
set -euo pipefail
case "${1:-}" in closed|open) DB_CASE="$1" ;; *) echo 'Usage: start-rt-stack.sh closed|open' >&2; exit 2 ;; esac
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03"
HARNESS_DIR="/Users/montaser/projects/corex-customers/tajwal-qa-work/harness"
mkdir -p "$HARNESS_DIR"
if lsof -nP -iTCP:3301 -iTCP:4474 -sTCP:LISTEN 2>/dev/null | rg -q ':(3301|4474) '; then
  echo 'Retest ports 3301/4474 are already occupied; refusing to overwrite their PID files.' >&2
  exit 1
fi
rm -f "$HARNESS_DIR/api-3301.pid" "$HARNESS_DIR/app-4474.pid"
nohup bash "$RUN_DIR/scripts/qa-run-rt.sh" --db "$DB_CASE" --api-start node api/dist/src/main.js >>"$HARNESS_DIR/api-3301.log" 2>&1 </dev/null &
api_pid=$!
printf '%s\n' "$api_pid" >"$HARNESS_DIR/api-3301.pid"
ready=0
for _ in $(seq 1 60); do
  status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:3301/api/health || true)"
  if [[ "$status" =~ ^2[0-9][0-9]$ ]]; then ready=1; break; fi
  if ! kill -0 "$api_pid" 2>/dev/null; then break; fi
  sleep 1
done
if (( ! ready )); then echo 'Retest API failed to become healthy; see harness/api-3301.log' >&2; exit 1; fi
bash "$RUN_DIR/scripts/qa-run-rt.sh" --db "$DB_CASE" --api true
nohup bash "$RUN_DIR/scripts/qa-run-rt.sh" --db "$DB_CASE" node "$RUN_DIR/scripts/serve-app.mjs" >>"$HARNESS_DIR/app-4474.log" 2>&1 </dev/null &
app_pid=$!
printf '%s\n' "$app_pid" >"$HARNESS_DIR/app-4474.pid"
ready=0
for _ in $(seq 1 60); do
  status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:4474/api/health || true)"
  if [[ "$status" =~ ^2[0-9][0-9]$ ]]; then ready=1; break; fi
  if ! kill -0 "$app_pid" 2>/dev/null; then break; fi
  sleep 1
done
if (( ! ready )); then echo 'Retest app failed to become healthy; see harness/app-4474.log' >&2; exit 1; fi
bash "$RUN_DIR/scripts/qa-run-rt.sh" --db "$DB_CASE" --api --app true
printf 'Retest stack ready: DB_CASE=%s API_PID=%s APP_PID=%s\n' "$DB_CASE" "$api_pid" "$app_pid"

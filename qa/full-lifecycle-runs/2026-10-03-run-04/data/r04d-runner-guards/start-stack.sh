#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04"
HARNESS_DIR="/Users/montaser/projects/corex-customers/tajwal-qa-work/harness"
mkdir -p "$HARNESS_DIR"
api_existing="$(lsof -nP -t -iTCP:3400 -sTCP:LISTEN 2>/dev/null || true)"
app_existing="$(lsof -nP -t -iTCP:4573 -sTCP:LISTEN 2>/dev/null || true)"
if [[ -n "$app_existing" ]]; then
  echo "Run 04 app port occupied (PID=$app_existing); refusing to overwrite PID files." >&2
  exit 1
fi
if [[ -n "$api_existing" ]]; then
  api_pid="$(tr -d '[:space:]' <"$HARNESS_DIR/api-3400.pid" 2>/dev/null || true)"
  [[ "$api_existing" == "$api_pid" ]] || { echo "Run 04 API port occupied by unrecorded PID(s) $api_existing; refusing to continue." >&2; exit 1; }
  bash "$RUN_DIR/scripts/qa-run.sh" --api true
else
  rm -f "$HARNESS_DIR/api-3400.pid" "$HARNESS_DIR/api-3400-launcher.pid"
  nohup bash "$RUN_DIR/scripts/qa-run.sh" --api-start -- pnpm -C api dev >>"$HARNESS_DIR/api-3400.log" 2>&1 </dev/null &
  api_launcher_pid=$!
  printf '%s\n' "$api_launcher_pid" >"$HARNESS_DIR/api-3400-launcher.pid"
  ready=0
  for _ in $(seq 1 60); do
    status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:3400/api/health || true)"
    if [[ "$status" =~ ^2[0-9][0-9]$ ]]; then ready=1; break; fi
    if ! kill -0 "$api_launcher_pid" 2>/dev/null; then break; fi
    sleep 1
  done
  (( ready )) || { echo "Run 04 API did not become healthy; see harness/api-3400.log" >&2; exit 1; }
  api_pid="$(lsof -nP -t -iTCP:3400 -sTCP:LISTEN 2>/dev/null | sort -u)"
  [[ -n "$api_pid" ]] || { echo "Run 04 API has no listener PID after health check." >&2; exit 1; }
  printf '%s\n' "$api_pid" >"$HARNESS_DIR/api-3400.pid"
  bash "$RUN_DIR/scripts/qa-run.sh" --api true
fi
rm -f "$HARNESS_DIR/app-4573.pid"
nohup bash "$RUN_DIR/scripts/qa-run.sh" node "$RUN_DIR/scripts/serve-app.mjs" >>"$HARNESS_DIR/app-4573.log" 2>&1 </dev/null &
app_pid=$!
printf '%s\n' "$app_pid" >"$HARNESS_DIR/app-4573.pid"
ready=0
for _ in $(seq 1 60); do
  status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:4573/api/health || true)"
  if [[ "$status" =~ ^2[0-9][0-9]$ ]]; then ready=1; break; fi
  if ! kill -0 "$app_pid" 2>/dev/null; then break; fi
  sleep 1
done
(( ready )) || { echo "Run 04 app did not become healthy; see harness/app-4573.log" >&2; exit 1; }
bash "$RUN_DIR/scripts/qa-run.sh" --api --app true
printf "Run 04 stack ready: DB=tajwal_qa_e2e_r04d API_PID=%s APP_PID=%s\n" "$api_pid" "$app_pid"

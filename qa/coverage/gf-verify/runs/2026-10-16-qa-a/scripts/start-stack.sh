#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
[[ $# == 1 ]] || { echo 'usage: start-stack.sh <tajwal_qa_gfva_target>' >&2; exit 2; }
. "$SCRIPT_DIR/qa-env.sh" "$1"
bash "$SCRIPT_DIR/guard-db.sh"

port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ -n "$(port_pids "$GFVA_API_PORT")" || -n "$(port_pids "$GFVA_APP_PORT")" ]]; then
  echo 'GF verify A stack refused: API 3741 or app 4941 is already in use.' >&2
  exit 1
fi

mkdir -p "$RUN_DIR/logs"
nohup env "PORT=$GFVA_API_PORT" "DATABASE_URL=$GFVA_DATABASE_URL" "PGDATABASE=$EXPECTED_DB" "TZ=Asia/Amman" node "$WORKTREE/api/dist/src/main.js" >"$RUN_DIR/logs/api-${EXPECTED_DB}.log" 2>&1 &
printf '%s\n' "$!" >"$GFVA_API_PID_FILE"

api_ready=0
for _ in $(seq 1 180); do
  status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${GFVA_API_PORT}/api/health" || true)"
  if [[ "$status" =~ ^2[0-9][0-9]$ ]]; then api_ready=1; break; fi
  sleep 1
done
[[ "$api_ready" == 1 ]] || { echo 'GF verify A API did not become healthy; see logs/api-*.log.' >&2; exit 1; }

nohup env "QA_APP_PORT=$GFVA_APP_PORT" "QA_API_PORT=$GFVA_API_PORT" "TAJWAL_E2E_WORKTREE=$WORKTREE" node "$SCRIPT_DIR/serve-app.mjs" >"$RUN_DIR/logs/app-${EXPECTED_DB}.log" 2>&1 &
printf '%s\n' "$!" >"$GFVA_APP_PID_FILE"

app_ready=0
for _ in $(seq 1 120); do
  status="$(curl -sS --max-time 2 -D - -o /dev/null -w $'\n%{http_code}' "http://127.0.0.1:${GFVA_APP_PORT}/api/health" || true)"
  code="${status##*$'\n'}"
  upstream="$(printf '%s\n' "$status" | awk 'tolower($1)=="x-qa-upstream-port:" {gsub("\r", "", $2); print $2}' | tail -n 1)"
  if [[ "$code" =~ ^2[0-9][0-9]$ && "$upstream" == "$GFVA_API_PORT" ]]; then app_ready=1; break; fi
  sleep 1
done
[[ "$app_ready" == 1 ]] || { echo 'GF verify A app proxy did not become healthy; see logs/app-*.log.' >&2; exit 1; }
bash "$SCRIPT_DIR/guard-db.sh"
printf 'STACK PASS database=%s api_port=%s app_port=%s\n' "$EXPECTED_DB" "$GFVA_API_PORT" "$GFVA_APP_PORT"

# Keep this owner shell alive so PTY/runner cleanup cannot reap its background
# children when the readiness checks finish. stop-stack.sh owns the PID files and
# ends both children; this loop then returns and closes the stack session.
api_pid="$(cat "$GFVA_API_PID_FILE")"
app_pid="$(cat "$GFVA_APP_PID_FILE")"
while kill -0 "$api_pid" 2>/dev/null && kill -0 "$app_pid" 2>/dev/null; do
  sleep 1
done

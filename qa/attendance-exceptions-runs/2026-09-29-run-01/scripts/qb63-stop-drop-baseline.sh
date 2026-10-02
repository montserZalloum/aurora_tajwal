#!/usr/bin/env bash
set -euo pipefail
RUN_DIR=/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01
. "$RUN_DIR/scripts/qb55-baseline-env.sh"
bash "$RUN_DIR/scripts/qb55-baseline-guard.sh"
for port in 4874 3701; do
  pid="$(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null | sort -u || true)"
  [[ -n "$pid" && "$pid" != *$'\n'* ]] || { echo "Baseline port $port lacks one owner" >&2; exit 2; }
  command="$(ps -p "$pid" -o command=)"
  if [[ "$port" == 4874 ]]; then
    [[ "$command" == *qb55-serve-baseline-app.mjs* ]] || { echo 'App owner mismatch' >&2; exit 3; }
  else
    [[ "$command" == *dist/src/main.js* ]] || { echo 'API owner mismatch' >&2; exit 3; }
  fi
  kill -TERM "$pid"
  for _ in {1..40}; do
    [[ -z "$(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)" ]] && break
    sleep .25
  done
  [[ -z "$(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)" ]] || { echo "Port $port did not stop" >&2; exit 4; }
done
connections="$(PGDATABASE=postgres PGAPPNAME=qp1-baseline-drop-check psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='tajwal_qa_att_r01_b_baseline'")"
[[ "$connections" == 0 ]] || { echo 'Baseline DB still has connections' >&2; exit 5; }
PGDATABASE=postgres PGAPPNAME=qp1-baseline-drop psql -X -v ON_ERROR_STOP=1 -c 'DROP DATABASE tajwal_qa_att_r01_b_baseline'
echo 'Baseline ports stopped and isolated clone dropped; main QP-1 stack untouched.'

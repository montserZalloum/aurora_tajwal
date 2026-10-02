#!/usr/bin/env bash
set -euo pipefail
api_start=0; check_api=0; check_app=0
while [[ "${1:-}" == --* ]]; do
  case "$1" in
    --api-start) api_start=1 ;;
    --api) check_api=1 ;;
    --app) check_app=1 ;;
    *) echo "Usage: qa-run.sh [--api-start] [--api] [--app] <command...>" >&2; exit 2 ;;
  esac
  shift
done
[[ $# -gt 0 ]] || { echo 'qa-run.sh: command required' >&2; exit 2; }
. "/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/part1-replay/scripts/qa-env.sh"
(( api_start )) && export PGAPPNAME=l2a-api
"/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/part1-replay/scripts/guard-db.sh"
if (( check_api )); then
  [[ -s "$TAJWAL_E2E_RUN_DIR/data/api.pid" ]] || { echo 'DB guard FAILED: API PID file absent' >&2; exit 1; }
  [[ "$(lsof -nP -t -iTCP:3820 -sTCP:LISTEN 2>/dev/null | sort -u)" == "$(cat "$TAJWAL_E2E_RUN_DIR/data/api.pid")" ]] || { echo 'DB guard FAILED: API listener/PID mismatch' >&2; exit 1; }
fi
if (( check_app )); then
  [[ -s "$TAJWAL_E2E_RUN_DIR/data/app.pid" ]] || { echo 'DB guard FAILED: app PID file absent' >&2; exit 1; }
  [[ "$(lsof -nP -t -iTCP:4993 -sTCP:LISTEN 2>/dev/null | sort -u)" == "$(cat "$TAJWAL_E2E_RUN_DIR/data/app.pid")" ]] || { echo 'DB guard FAILED: app listener/PID mismatch' >&2; exit 1; }
  curl -fsS --max-time 8 -D - http://localhost:4993/api/health -o /dev/null | rg -qi '^x-qa-upstream-port: 3820' || { echo 'DB guard FAILED: app proxy not connected to API 3820' >&2; exit 1; }
fi
exec "$@"

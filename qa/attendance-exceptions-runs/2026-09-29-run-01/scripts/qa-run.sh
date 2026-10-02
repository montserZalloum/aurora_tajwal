#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01"
api_start=0; guard_args=(); guard_count=0
while [[ "${1:-}" == --* ]]; do
  case "$1" in
    --api-start) api_start=1 ;;
    --api|--app) guard_args+=("$1"); guard_count=$((guard_count + 1)) ;;
    *) echo 'Usage: qa-run.sh [--api-start] [--api] [--app] <command...>' >&2; exit 2 ;;
  esac
  shift
done
[[ $# -gt 0 ]] || { echo 'Usage: qa-run.sh [--api-start] [--api] [--app] <command...>' >&2; exit 2; }
. "$RUN_DIR/scripts/qa-env.sh"
if (( api_start )); then export PGAPPNAME=qa-api-3700; fi
if (( guard_count )); then
  "$RUN_DIR/scripts/guard-db.sh" "${guard_args[@]}"
else
  "$RUN_DIR/scripts/guard-db.sh"
fi
exec "$@"

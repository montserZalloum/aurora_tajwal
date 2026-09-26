#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-25-run-01"
api_start=0
guard_args=()
while [[ "${1:-}" == --* ]]; do
  case "$1" in
    --api-start) api_start=1 ;;
    --api|--app) guard_args+=("$1") ;;
    *) echo "Usage: qa-run.sh [--api-start] [--api] [--app] <command...>" >&2; exit 2 ;;
  esac
  shift
done
if [[ $# -eq 0 ]]; then
  echo "Usage: qa-run.sh [--api-start] [--api] [--app] <command...>" >&2
  exit 2
fi
. "$RUN_DIR/scripts/qa-env.sh"
if (( api_start )); then export PGAPPNAME=qa-api-3100; fi
if (( ${#guard_args[@]} )); then
  "$RUN_DIR/scripts/guard-db.sh" "${guard_args[@]}"
else
  "$RUN_DIR/scripts/guard-db.sh"
fi
exec "$@"

#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01"
EXPECTED_DB="tajwal_qa_phosphate"
create_mode=0 api_flag=0 app_flag=0
command_args=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --create-from-template0) create_mode=1; shift ;;
    --api) api_flag=1; shift ;;
    --app) app_flag=1; shift ;;
    --) shift; command_args=("$@"); break ;;
    *) command_args=("$@"); break ;;
  esac
done
. "$RUN_DIR/scripts/qa-env.sh"
if (( create_mode )); then
  (( ${#command_args[@]} == 0 )) || { echo 'Usage: qa-run.sh --create-from-template0' >&2; exit 2; }
  export PGDATABASE=postgres QA_DB_CREATE_TARGET="$EXPECTED_DB" QA_DB_CREATE_TEMPLATE=template0
  "$RUN_DIR/scripts/guard-db.sh" --create-from-template0
  createdb --maintenance-db=postgres --template=template0 "$EXPECTED_DB"
  printf 'Created fresh database %s from template0\n' "$EXPECTED_DB"
  exit 0
fi
(( ${#command_args[@]} > 0 )) || { echo 'Usage: qa-run.sh [--api] [--app] -- <command...>' >&2; exit 2; }
if (( api_flag && app_flag )); then "$RUN_DIR/scripts/guard-db.sh" --api --app
elif (( api_flag )); then "$RUN_DIR/scripts/guard-db.sh" --api
elif (( app_flag )); then "$RUN_DIR/scripts/guard-db.sh" --app
else "$RUN_DIR/scripts/guard-db.sh"
fi
cd "$WORKTREE"
exec "${command_args[@]}"

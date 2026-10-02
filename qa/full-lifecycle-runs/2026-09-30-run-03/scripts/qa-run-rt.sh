#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03"
db_case='' create_mode=0 api_start=0 api_flag=0 app_flag=0
command_args=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --db) [[ $# -ge 2 ]] || { echo 'Usage: qa-run-rt.sh --db closed|open [options] command...' >&2; exit 2; }; db_case="$2"; shift 2 ;;
    --create-from-template) create_mode=1; shift ;;
    --api-start) api_start=1; shift ;;
    --api) api_flag=1; shift ;;
    --app) app_flag=1; shift ;;
    --) shift; command_args=("$@"); break ;;
    *) command_args=("$@"); break ;;
  esac
done
[[ -n "$db_case" ]] || { echo 'Usage: qa-run-rt.sh --db closed|open [options] command...' >&2; exit 2; }
. "$RUN_DIR/scripts/qa-env-rt.sh" "$db_case"

if (( create_mode )); then
  (( ${#command_args[@]} == 0 && !api_start && !api_flag && !app_flag )) || { echo 'Usage: qa-run-rt.sh --db <case> --create-from-template' >&2; exit 2; }
  export PGDATABASE=postgres QA_DB_CREATE_TARGET="$EXPECTED_DB" QA_DB_CREATE_TEMPLATE="$TEMPLATE_DB"
  "$RUN_DIR/scripts/guard-db.sh" --create-retest
  createdb --maintenance-db=postgres --template="$TEMPLATE_DB" "$EXPECTED_DB"
  printf 'Created retest database %s from %s\n' "$EXPECTED_DB" "$TEMPLATE_DB"
  exit 0
fi

(( ${#command_args[@]} > 0 )) || { echo 'qa-run-rt.sh requires a command' >&2; exit 2; }
if (( api_start )); then
  export PGAPPNAME=qa-api-3301
  eval "$(python3 - <<'PYAPP'
import os, shlex
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode
p=urlsplit(os.environ['DATABASE_URL']); q=dict(parse_qsl(p.query,keep_blank_values=True)); q['application_name']='qa-api-3301'
print('export DATABASE_URL='+shlex.quote(urlunsplit((p.scheme,p.netloc,p.path,urlencode(q),p.fragment))))
PYAPP
)"
fi
if (( api_flag && app_flag )); then "$RUN_DIR/scripts/guard-db.sh" --api --app
elif (( api_flag )); then "$RUN_DIR/scripts/guard-db.sh" --api
elif (( app_flag )); then "$RUN_DIR/scripts/guard-db.sh" --app
else "$RUN_DIR/scripts/guard-db.sh"
fi
cd "$WORKTREE"
exec "${command_args[@]}"

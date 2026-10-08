#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04"
EXPECTED_DB="tajwal_qa_e2e_r04e"
api_start=0 create_mode=0 clone_mode=0 snapshot_mode=0 snapshot_name='' api_flag=0 app_flag=0
command_args=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --api-start) api_start=1; shift ;;
    --create-from-template0) create_mode=1; shift ;;
    --create-from-snapshot) clone_mode=1; shift ;;
    --snapshot) [[ $# -ge 2 ]] || { echo 'Usage: qa-run.sh --snapshot <RUN-04e-snapshot-name>' >&2; exit 2; }; snapshot_mode=1; snapshot_name="$2"; shift 2 ;;
    --api) api_flag=1; shift ;;
    --app) app_flag=1; shift ;;
    --) shift; command_args=("$@"); break ;;
    *) command_args=("$@"); break ;;
  esac
done
. "$RUN_DIR/scripts/qa-env.sh"

if (( create_mode )); then
  if (( ${#command_args[@]} )); then echo "Usage: qa-run.sh --create-from-template0" >&2; exit 2; fi
  export PGDATABASE=postgres QA_DB_CREATE_TARGET="$EXPECTED_DB" QA_DB_CREATE_TEMPLATE=template0
  "$RUN_DIR/scripts/guard-db.sh" --create-from-template0
  createdb --maintenance-db=postgres --template=template0 "$EXPECTED_DB"
  printf 'Created fresh database %s from template0\n' "$EXPECTED_DB"
  exit 0
fi
if (( clone_mode )); then
  if (( ${#command_args[@]} )) || (( api_start || api_flag || app_flag )); then echo "Usage: qa-run.sh --create-from-snapshot" >&2; exit 2; fi
  export PGDATABASE=postgres QA_DB_CREATE_TARGET="$EXPECTED_DB" QA_DB_CREATE_TEMPLATE="tajwal_qa_e2e_r04_snap_setup"
  "$RUN_DIR/scripts/guard-db.sh" --create-from-snapshot
  createdb --maintenance-db=postgres --template="$QA_DB_CREATE_TEMPLATE" "$EXPECTED_DB"
  exists="$(PGDATABASE=postgres PGAPPNAME=qa-guard-admin psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$EXPECTED_DB')")"
  [[ "$exists" == t ]] || { echo "Snapshot clone did not produce $EXPECTED_DB" >&2; exit 1; }
  printf 'Created database %s from snapshot template %s\n' "$EXPECTED_DB" "$QA_DB_CREATE_TEMPLATE"
  exit 0
fi
if (( snapshot_mode )); then
  if (( ${#command_args[@]} )) || (( api_start || api_flag || app_flag )); then echo "Usage: qa-run.sh --snapshot <RUN-04-snapshot-name>" >&2; exit 2; fi
  export PGDATABASE=postgres QA_DB_SNAPSHOT_TARGET="$snapshot_name" QA_DB_SNAPSHOT_TEMPLATE="$EXPECTED_DB"
  "$RUN_DIR/scripts/guard-db.sh" --create-snapshot
  createdb --maintenance-db=postgres --template="$EXPECTED_DB" "$snapshot_name"
  exists="$(PGDATABASE=postgres PGAPPNAME=qa-guard-snapshot psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$snapshot_name')")"
  [[ "$exists" == t ]] || { echo "Snapshot creation did not produce $snapshot_name" >&2; exit 1; }
  printf 'Created snapshot %s from template %s\n' "$snapshot_name" "$EXPECTED_DB"
  exit 0
fi
if (( ${#command_args[@]} == 0 )); then
  echo "Usage: qa-run.sh [--api-start] [--api] [--app] <command...>" >&2; exit 2
fi
if (( api_start )); then
  export PGAPPNAME=qa-api-3400
  eval "$(python3 - <<'PYAPP'
import os, shlex
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode
p = urlsplit(os.environ['DATABASE_URL']); q = dict(parse_qsl(p.query, keep_blank_values=True)); q['application_name']='qa-api-3400'
print('export DATABASE_URL=' + shlex.quote(urlunsplit((p.scheme,p.netloc,p.path,urlencode(q),p.fragment))))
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

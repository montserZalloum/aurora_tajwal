#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
RUN_DIR=/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01
. "$SCRIPT_DIR/AR00-qa-env.sh"
export AR_CLONE_SOURCE=tajwal_qa_e2e_r02_retest2
"$SCRIPT_DIR/AR00-guard-db.sh" --clone

# Connect to maintenance DB, not the source. The source query is read-only and
# excludes this maintenance connection, so a zero proves no source sessions exist.
activity="$(PGDATABASE=postgres PGAPPNAME=AR00-source-preflight psql --no-psqlrc --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 --dbname postgres --command "SELECT count(*) FROM pg_stat_activity WHERE datname = 'tajwal_qa_e2e_r02_retest2' AND pid <> pg_backend_pid()")"
if [[ "$activity" != "0" ]]; then
  echo "AR source preflight stopped: source connection count is not zero" >&2
  exit 1
fi
exists="$(PGDATABASE=postgres PGAPPNAME=AR00-target-preflight psql --no-psqlrc --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 --dbname postgres --command "SELECT count(*) FROM pg_database WHERE datname = 'tajwal_qa_amend_rt01'")"
if [[ "$exists" != "0" ]]; then
  echo "AR clone creation stopped: target already exists" >&2
  exit 1
fi
printf 'source_database=tajwal_qa_e2e_r02_retest2\nother_source_connections=%s\ntarget_database=tajwal_qa_amend_rt01\n' "$activity" > "$RUN_DIR/data/AR00-source-clone-preflight.txt"
chmod 600 "$RUN_DIR/data/AR00-source-clone-preflight.txt"
PGDATABASE=postgres PGAPPNAME=AR00-clone psql --no-psqlrc --quiet --set ON_ERROR_STOP=1 --dbname postgres --command 'CREATE DATABASE "tajwal_qa_amend_rt01" TEMPLATE "tajwal_qa_e2e_r02_retest2"'
printf 'CREATE DATABASE tajwal_qa_amend_rt01 TEMPLATE tajwal_qa_e2e_r02_retest2: completed\n' > "$RUN_DIR/data/AR00-clone.txt"
chmod 600 "$RUN_DIR/data/AR00-clone.txt"
cat "$RUN_DIR/data/AR00-source-clone-preflight.txt" "$RUN_DIR/data/AR00-clone.txt"

#!/usr/bin/env bash
set -euo pipefail
RUN_DIR=/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01
. "$RUN_DIR/scripts/qa-env.sh"
"$RUN_DIR/scripts/guard-db.sh"
source_db=tajwal_qa_att_r01_after_import
target_db=tajwal_qa_att_r01_b_baseline
[[ -z "$(lsof -nP -t -iTCP:3701 -sTCP:LISTEN 2>/dev/null || true)" ]] || { echo 'Baseline API port occupied' >&2; exit 2; }
[[ -z "$(lsof -nP -t -iTCP:4874 -sTCP:LISTEN 2>/dev/null || true)" ]] || { echo 'Baseline app port occupied' >&2; exit 2; }
count="$(PGDATABASE=postgres PGAPPNAME=qp1-baseline-precheck psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='$target_db'")"
[[ "$count" == 0 ]] || { echo 'Baseline DB already exists' >&2; exit 3; }
connections="$(PGDATABASE=postgres PGAPPNAME=qp1-baseline-precheck psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='$source_db'")"
[[ "$connections" == 0 ]] || { echo 'After-import snapshot has connections' >&2; exit 4; }
PGDATABASE=postgres PGAPPNAME=qp1-baseline-clone psql -X -v ON_ERROR_STOP=1 -c "CREATE DATABASE $target_db TEMPLATE $source_db"

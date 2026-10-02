#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01"
. "$RUN_DIR/scripts/qa-env.sh"
"$RUN_DIR/scripts/guard-db.sh"
# The only maintenance-database write is the explicitly permitted create operation.
# PGHOST/PGPORT/PGUSER/PGPASSWORD were derived from the QA URL and are never printed.
PGDATABASE=postgres PGAPPNAME=qa-db-create psql -X -v ON_ERROR_STOP=1 \
  -c 'CREATE DATABASE tajwal_qa_att_r01 TEMPLATE template0'

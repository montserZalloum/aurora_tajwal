#!/usr/bin/env bash
set -euo pipefail
RUN_DIR=/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01
. "$RUN_DIR/scripts/qa-env.sh"
"$RUN_DIR/scripts/guard-db.sh"
[[ -z "$(lsof -nP -t -iTCP:3700 -sTCP:LISTEN 2>/dev/null || true)" ]] || { echo 'Snapshot refused: API running' >&2; exit 2; }
connections="$(PGDATABASE=postgres PGAPPNAME=qa-db-snapshot-check psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='tajwal_qa_att_r01'")"
[[ "$connections" == 0 ]] || { echo 'Snapshot refused: source has open connections' >&2; exit 3; }
PGDATABASE=postgres PGAPPNAME=qa-db-snapshot psql -X -v ON_ERROR_STOP=1 -c 'CREATE DATABASE tajwal_qa_att_r01_after_decisions TEMPLATE tajwal_qa_att_r01'

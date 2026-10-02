#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01"
SNAPSHOT="${1:-}"
case "$SNAPSHOT" in
  tajwal_qa_att_r01_snap_seeded|tajwal_qa_att_r01_after_setup) ;;
  *) echo 'Snapshot refused: unexpected database name' >&2; exit 2 ;;
esac
. "$RUN_DIR/scripts/qa-env.sh"
"$RUN_DIR/scripts/guard-db.sh"
if [[ -s "$RUN_DIR/data/api.pid" ]] && kill -0 "$(tr -d '[:space:]' <"$RUN_DIR/data/api.pid")" 2>/dev/null; then
  echo 'Snapshot refused: stop QP-1 API before cloning its database' >&2; exit 3
fi
connections="$(PGDATABASE=postgres PGAPPNAME=qa-db-snapshot-check psql -X -q -A -t -v ON_ERROR_STOP=1 \
  -c "SELECT count(*) FROM pg_stat_activity WHERE datname='tajwal_qa_att_r01'")"
if [[ "$connections" != 0 ]]; then echo 'Snapshot refused: source has open connections' >&2; exit 4; fi
PGDATABASE=postgres PGAPPNAME=qa-db-snapshot psql -X -v ON_ERROR_STOP=1 \
  -c "CREATE DATABASE $SNAPSHOT TEMPLATE tajwal_qa_att_r01"

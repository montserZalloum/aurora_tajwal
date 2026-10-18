#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
POSTGRES_URL='postgres://tajwal:tajwal@localhost:5433/postgres'
STAGE="${1:-}"
case "$STAGE" in
  primary) SOURCE_DB='tajwal_qa_gdpb_notyet'; SNAPSHOT_DB='tajwal_qa_gdpb_notyet_after_primary' ;;
  g19) SOURCE_DB='tajwal_qa_gdpb_transmitted'; SNAPSHOT_DB='tajwal_qa_gdpb_transmitted_after_g19' ;;
  proposed) SOURCE_DB='tajwal_qa_gdpb_proposed'; SNAPSHOT_DB='tajwal_qa_gdpb_proposed_after_recovery' ;;
  zero) SOURCE_DB='tajwal_qa_gdpb_zerodelta'; SNAPSHOT_DB='tajwal_qa_gdpb_zerodelta_after_zero' ;;
  transmitted-trace-g19) SOURCE_DB='tajwal_qa_gdpb_transmitted_trace'; SNAPSHOT_DB='tajwal_qa_gdpb_transmitted_trace_after_g19' ;;
  proposed-trace-refusal) SOURCE_DB='tajwal_qa_gdpb_proposed_trace'; SNAPSHOT_DB='tajwal_qa_gdpb_proposed_trace_after_refusal' ;;
  *) echo 'Snapshot stage is not allowlisted.' >&2; exit 1 ;;
esac

existing="$(rtk psql "$POSTGRES_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SNAPSHOT_DB}'" | tr -d '\r\n')"
[[ "$existing" == 0 ]] || { echo "$SNAPSHOT_DB already exists; refusing to alter it." >&2; exit 1; }
connections="$(rtk psql "$POSTGRES_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${SOURCE_DB}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "$SOURCE_DB has active connections; stop the QA app/API before snapshotting." >&2; exit 1; }
rtk psql "$POSTGRES_URL" -X -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE ${SNAPSHOT_DB} TEMPLATE ${SOURCE_DB}"
cat >"$RUN_DIR/snapshots/${SNAPSHOT_DB}.json" <<JSON
{
  "database": "${SNAPSHOT_DB}",
  "template": "${SOURCE_DB}",
  "stage": "${STAGE}"
}
JSON
printf 'SNAPSHOT PASS database=%s template=%s stage=%s\n' "$SNAPSHOT_DB" "$SOURCE_DB" "$STAGE"

#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
SOURCE_DB='tajwal_qa_gdpa_gold05_imp'
STAGE_DB="${1:-}"
MAINTENANCE_URL='postgres://tajwal:tajwal@localhost:5433/postgres'
case "$STAGE_DB" in
  tajwal_qa_gdpa_gold05_imp_after_setup|tajwal_qa_gdpa_gold05_imp_after_g93|tajwal_qa_gdpa_gold05_imp_after_sheets|tajwal_qa_gdpa_gold05_imp_after_audit|tajwal_qa_gdpa_gold05_imp_after_closed) ;;
  *) echo 'GDP QA snapshot refused: target stage is not allowlisted.' >&2; exit 1 ;;
esac
[[ -z "$(lsof -nP -t -iTCP:3761 -sTCP:LISTEN 2>/dev/null || true)" ]] || { echo 'Stop the lane API before snapshotting its database.' >&2; exit 1; }
[[ -z "$(lsof -nP -t -iTCP:4961 -sTCP:LISTEN 2>/dev/null || true)" ]] || { echo 'Stop the lane app before snapshotting its database.' >&2; exit 1; }
source_exists="$(rtk psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SOURCE_DB}'" | tr -d '\r\n')"
[[ "$source_exists" == 1 ]] || { echo 'GDP QA source clone is missing.' >&2; exit 1; }
source_connections="$(rtk psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${SOURCE_DB}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
[[ "$source_connections" == 0 ]] || { echo 'GDP QA source clone has active connections; snapshot was not created.' >&2; exit 1; }
target_exists="$(rtk psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${STAGE_DB}'" | tr -d '\r\n')"
[[ "$target_exists" == 0 ]] || { echo 'GDP QA stage snapshot already exists; refusing to alter it.' >&2; exit 1; }
rtk psql "$MAINTENANCE_URL" -X -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE ${STAGE_DB} TEMPLATE ${SOURCE_DB}"
printf '%s\t%s\t%s\n' "$STAGE_DB" "$SOURCE_DB" '1299' | tee -a "$RUN_DIR/snapshots/database-clones.tsv"
printf 'SNAPSHOT PASS database=%s source=%s\n' "$STAGE_DB" "$SOURCE_DB"

#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
SOURCE_DB='tajwal_qa_gdpa_gold05_imp_after_setup'
TARGET_DB='tajwal_qa_gdpa_gold05_imp_after_controls'
MAINTENANCE_URL='postgres://tajwal:tajwal@localhost:5433/postgres'

[[ -z "$(lsof -nP -t -iTCP:3761 -sTCP:LISTEN 2>/dev/null || true)" ]] || { echo 'Stop the lane API before cloning the control world.' >&2; exit 1; }
[[ -z "$(lsof -nP -t -iTCP:4961 -sTCP:LISTEN 2>/dev/null || true)" ]] || { echo 'Stop the lane app before cloning the control world.' >&2; exit 1; }
source_exists="$(rtk psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SOURCE_DB}'" | tr -d '\r\n')"
[[ "$source_exists" == 1 ]] || { echo 'The after-setup snapshot is missing.' >&2; exit 1; }
source_connections="$(rtk psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${SOURCE_DB}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
[[ "$source_connections" == 0 ]] || { echo 'The after-setup snapshot has active connections; control clone was not created.' >&2; exit 1; }
target_exists="$(rtk psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET_DB}'" | tr -d '\r\n')"
[[ "$target_exists" == 0 ]] || { echo 'The control clone already exists; refusing to alter it.' >&2; exit 1; }
rtk psql "$MAINTENANCE_URL" -X -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE ${TARGET_DB} TEMPLATE ${SOURCE_DB}"

MIGRATION_URL="postgres://tajwal:tajwal@localhost:5433/${TARGET_DB}"
if ! DATABASE_URL="$MIGRATION_URL" rtk pnpm -C "$WORKTREE/api" db:migrate >"$RUN_DIR/logs/migrate-${TARGET_DB}.log" 2>&1; then
  rtk tail -80 "$RUN_DIR/logs/migrate-${TARGET_DB}.log" >&2
  exit 1
fi
migration_head="$(rtk psql "$MIGRATION_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
[[ "$migration_head" == 1299 ]] || { echo "${TARGET_DB} reached migration ${migration_head}, expected 1299." >&2; exit 1; }
printf '%s\t%s\t%s\n' "$TARGET_DB" "$SOURCE_DB" "$migration_head" | tee -a "$RUN_DIR/snapshots/database-clones.tsv"
printf 'CONTROL SNAPSHOT PASS database=%s source=%s migration=%s\n' "$TARGET_DB" "$SOURCE_DB" "$migration_head"

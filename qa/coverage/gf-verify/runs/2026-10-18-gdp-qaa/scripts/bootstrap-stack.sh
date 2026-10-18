#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET_DB="${1:-tajwal_qa_gdpa_gold05_imp}"
SOURCE_DB='tajwal_qa_gold05_202605_snap_imported'
MAINTENANCE_URL='postgres://tajwal:tajwal@localhost:5433/postgres'
case "$TARGET_DB" in
  tajwal_qa_gdpa_gold05_imp) ;;
  *) echo 'GDP QA lane A bootstrap refused: target database is not the assigned clone.' >&2; exit 1 ;;
esac
. "$SCRIPT_DIR/qa-env.sh" "$TARGET_DB"
mkdir -p "$RUN_DIR/logs" "$RUN_DIR/sql" "$RUN_DIR/snapshots"

exists="$(rtk psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET_DB}'" | tr -d '\r\n')"
[[ "$exists" == 0 ]] || { echo 'The assigned QA clone already exists; refusing to alter it.' >&2; exit 1; }
source_exists="$(rtk psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SOURCE_DB}'" | tr -d '\r\n')"
[[ "$source_exists" == 1 ]] || { echo 'The assigned imported Golden May snapshot is missing.' >&2; exit 1; }
source_connections="$(rtk psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${SOURCE_DB}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
[[ "$source_connections" == 0 ]] || { echo 'Golden May snapshot has active connections; clone was not created.' >&2; exit 1; }
rtk psql "$MAINTENANCE_URL" -X -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE ${TARGET_DB} TEMPLATE ${SOURCE_DB}"

MIGRATION_URL="postgres://tajwal:tajwal@localhost:5433/${TARGET_DB}"
if ! DATABASE_URL="$MIGRATION_URL" rtk pnpm -C "$WORKTREE/api" db:migrate >"$RUN_DIR/logs/migrate-${TARGET_DB}.log" 2>&1; then
  rtk tail -80 "$RUN_DIR/logs/migrate-${TARGET_DB}.log" >&2
  exit 1
fi
migration_head="$(rtk psql "$MIGRATION_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
[[ "$migration_head" == 1299 ]] || { echo "${TARGET_DB} reached migration ${migration_head}, expected 1299." >&2; exit 1; }
printf '%s\t%s\t%s\n' "$TARGET_DB" "$SOURCE_DB" "$migration_head" | tee -a "$RUN_DIR/snapshots/database-clones.tsv"
"$SCRIPT_DIR/guard-db.sh"

rtk pnpm -C "$WORKTREE/api" build >"$RUN_DIR/logs/api-build.log" 2>&1
rtk pnpm -C "$WORKTREE/app" exec vite build >"$RUN_DIR/logs/app-build.log" 2>&1
[[ -s "$WORKTREE/app/dist/index.html" ]] || { echo 'Built app entrypoint is missing.' >&2; exit 1; }
printf 'BUILD PASS api=dist/src/main.js app=app/dist/index.html\n'

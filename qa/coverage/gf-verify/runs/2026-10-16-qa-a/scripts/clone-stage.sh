#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
[[ $# == 2 ]] || { echo 'usage: clone-stage.sh <approved-source-snapshot> <tajwal_qa_gfva_target>' >&2; exit 2; }
SOURCE_DB="$1"
TARGET_DB="$2"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET_DB"

[[ "$SOURCE_DB" != "$TARGET_DB" ]] || { echo 'GF verify A clone refused: source and target are identical.' >&2; exit 1; }
existing="$(PGDATABASE=postgres psql "postgres://tajwal:tajwal@localhost:5433/postgres" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET_DB}'" | tr -d '\r\n')"
[[ "$existing" == 0 ]] || { echo "GF verify A clone refused: $TARGET_DB already exists; it was not created by this run." >&2; exit 1; }

QA_DB_CREATE_TARGET="$TARGET_DB" QA_DB_CREATE_TEMPLATE="$SOURCE_DB" PGDATABASE=postgres bash "$SCRIPT_DIR/guard-db.sh" --maintenance --clone-from "$SOURCE_DB"
PGDATABASE=postgres createdb --template="$SOURCE_DB" "$TARGET_DB"
bash "$SCRIPT_DIR/guard-db.sh"

# Migrations always receive the explicit lane URL; copied .env defaults are never used.
DATABASE_URL="postgres://tajwal:tajwal@localhost:5433/$TARGET_DB" pnpm -C "$WORKTREE/api" db:migrate >"$RUN_DIR/logs/migrate-${TARGET_DB}.log" 2>&1
migration_head="$(psql "$GFVA_DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
[[ "$migration_head" =~ ^[0-9]+$ ]] || { echo "GF verify A migration failed to record a head for $TARGET_DB." >&2; exit 1; }
printf 'CLONE PASS target=%s source=%s migration=%s\n' "$TARGET_DB" "$SOURCE_DB" "$migration_head"

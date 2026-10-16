#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SOURCE_DB="${1:-}"
case "$SOURCE_DB" in
  tajwal_qa_cem05_202605_snap_world) TARGET=rules ;;
  tajwal_qa_amco_202607_snap_world) TARGET=amco ;;
  tajwal_qa_cemo05_202605_snap_world) TARGET=cemo05 ;;
  tajwal_qa_cemo05_202605_snap_sheets_approved) TARGET=sheets ;;
  tajwal_qa_shut0405_202605_snap_world) TARGET=shutdown ;;
  tajwal_qa_cemo_202607_snap_computed_wc) TARGET=g61 ;;
  tajwal_qa_shut0405_202605_snap_computed) TARGET=g74 ;;
  tajwal_qa_phosphate_snap_closed) TARGET=g74closed ;;
  *) echo 'GF QA lane B clone refused: source snapshot is not allowlisted.' >&2; exit 1 ;;
esac
TARGET="tajwal_qa_gfvb_${TARGET}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
exists="$(PGDATABASE=postgres psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
[[ "$exists" == 0 ]] || { echo "$TARGET already exists; clone bootstrap refuses to alter an existing database." >&2; exit 1; }
source_exists="$(PGDATABASE=postgres psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SOURCE_DB}'" | tr -d '\r\n')"
[[ "$source_exists" == 1 ]] || { echo "Source snapshot $SOURCE_DB does not exist." >&2; exit 1; }
PGDATABASE=postgres createdb --maintenance-db=postgres --template="$SOURCE_DB" "$TARGET"
printf 'CLONE PASS target=%s source=%s\n' "$TARGET" "$SOURCE_DB"
pnpm -C "$WORKTREE/api" db:migrate >"$RUN_DIR/logs/migrate-${TARGET}.log" 2>&1
migration_head="$(psql -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
[[ "$migration_head" =~ ^[0-9]+$ ]] || { echo "Migration head is unavailable for $TARGET." >&2; exit 1; }
printf 'MIGRATE PASS database=%s migration=%s\n' "$TARGET" "$migration_head"
snapshot="${TARGET}_after_migrate"
[[ "$snapshot" == tajwal_qa_gfvb_* ]] || { echo 'Snapshot prefix guard failed.' >&2; exit 1; }
snapshot_exists="$(PGDATABASE=postgres psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${snapshot}'" | tr -d '\r\n')"
[[ "$snapshot_exists" == 0 ]] || { echo "$snapshot already exists; refusing to replace it." >&2; exit 1; }
PGDATABASE=postgres createdb --maintenance-db=postgres --template="$TARGET" "$snapshot"
printf 'SNAPSHOT PASS database=%s stage=after_migrate\n' "$snapshot"

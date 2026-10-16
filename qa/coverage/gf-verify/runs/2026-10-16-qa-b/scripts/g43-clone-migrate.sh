#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-}"
case "$TARGET" in
  tajwal_qa_gfvb_amco_delta1) SOURCE_DB=tajwal_qa_amco_202607_snap_world ;;
  tajwal_qa_gfvb_amco_g43) SOURCE_DB=tajwal_qa_amco_202607_r2_snap_computed ;;
  *) echo 'G-43 clone refused: target is not allowlisted.' >&2; exit 1 ;;
esac
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"

exists="$(PGDATABASE=postgres psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
[[ "$exists" == 0 ]] || { echo "$TARGET already exists; refusing to alter it." >&2; exit 1; }
source_exists="$(PGDATABASE=postgres psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SOURCE_DB}'" | tr -d '\r\n')"
[[ "$source_exists" == 1 ]] || { echo "AMCO source snapshot $SOURCE_DB does not exist." >&2; exit 1; }
PGDATABASE=postgres createdb --maintenance-db=postgres --template="$SOURCE_DB" "$TARGET"
printf 'CLONE PASS target=%s source=%s\n' "$TARGET" "$SOURCE_DB"

if [[ "$TARGET" == tajwal_qa_gfvb_amco_g43 ]]; then
  psql -X -q -v ON_ERROR_STOP=1 -d "$TARGET" -f "$SCRIPT_DIR/../sql/g43-amco-source-data-preflight.sql" >"$RUN_DIR/logs/g43-source-data-preflight.txt" 2>&1
fi
psql -X -q -v ON_ERROR_STOP=1 -d "$TARGET" -f "$SCRIPT_DIR/../sql/g43-amco-environment-workaround-rename-later-job-title.sql" >"$RUN_DIR/logs/g43-environment-workaround-${TARGET}.txt" 2>&1
psql -X -q -v ON_ERROR_STOP=1 -d "$TARGET" -f "$SCRIPT_DIR/../sql/g43-amco-source-preflight.sql" >"$RUN_DIR/logs/g43-post-workaround-preflight-${TARGET}.txt" 2>&1

DATABASE_URL="postgres://tajwal:tajwal@localhost:5433/${TARGET}" pnpm -C "$WORKTREE/api" db:migrate >"$RUN_DIR/logs/migrate-${TARGET}.log" 2>&1
migration_head="$(psql -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
[[ "$migration_head" =~ ^[0-9]+$ ]] || { echo "Migration head is unavailable for $TARGET." >&2; exit 1; }
snapshot="${TARGET}_after_migrate"
snapshot_exists="$(PGDATABASE=postgres psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${snapshot}'" | tr -d '\r\n')"
[[ "$snapshot_exists" == 0 ]] || { echo "$snapshot already exists; refusing to replace it." >&2; exit 1; }
PGDATABASE=postgres createdb --maintenance-db=postgres --template="$TARGET" "$snapshot"
printf 'MIGRATE PASS database=%s migration=%s snapshot=%s\n' "$TARGET" "$migration_head" "$snapshot"

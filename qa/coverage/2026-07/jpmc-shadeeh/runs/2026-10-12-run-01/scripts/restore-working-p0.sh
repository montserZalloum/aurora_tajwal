#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
TARGET='tajwal_qa_jpmc_202607'
SNAPSHOT='tajwal_qa_jpmc_202607_snap_p0'
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"

[[ "$EXPECTED_DB" == "$TARGET" ]] || { echo 'JPMC & Shadeeh restore refused: wrong target.' >&2; exit 1; }
python3 - "$RUN_DIR/snapshots/${SNAPSHOT}.json" "$TARGET" "$SNAPSHOT" <<'PY'
import json, sys
path, target, snapshot = sys.argv[1:]
with open(path, encoding='utf-8') as stream:
    record = json.load(stream)
if record.get('snapshot') != snapshot or record.get('source_database') != target or record.get('stage') != 'p0':
    raise SystemExit('JPMC & Shadeeh restore refused: the retained snapshot record is not the target p0 snapshot.')
PY

"$SCRIPT_DIR/guard-db.sh"
"$SCRIPT_DIR/stop-stack.sh" "$TARGET"

target_exists="$(psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
snapshot_exists="$(psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SNAPSHOT}'" | tr -d '\r\n')"
[[ "$target_exists" == 1 && "$snapshot_exists" == 1 ]] || { echo 'JPMC & Shadeeh restore refused: target or p0 snapshot is missing.' >&2; exit 1; }

for database in "$TARGET" "$SNAPSHOT"; do
  connections="$(psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${database}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
  [[ "$connections" == 0 ]] || { echo "JPMC & Shadeeh restore refused: $connections connection(s) remain on $database." >&2; exit 1; }
done

PGDATABASE=postgres dropdb "$TARGET"
PGDATABASE=postgres createdb --template="$SNAPSHOT" "$TARGET"
"$SCRIPT_DIR/guard-db.sh"
migration_head="$(psql -d "$TARGET" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
[[ "$migration_head" == 1280 ]] || { echo "JPMC & Shadeeh restore failed: unexpected migration head $migration_head." >&2; exit 1; }
pnpm -C "$WORKTREE/tools/e2e" exec tsx "$SCRIPT_DIR/readback-p0.ts"
printf 'JPMC & SHADEEH WORKING DATABASE RESTORED database=%s source=%s migration=%s seed=p0\n' "$TARGET" "$SNAPSHOT" "$migration_head"

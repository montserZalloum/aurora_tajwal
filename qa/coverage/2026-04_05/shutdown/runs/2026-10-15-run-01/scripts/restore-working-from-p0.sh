#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET='tajwal_qa_shut0405_202605'
SNAPSHOT='tajwal_qa_shut0405_202605_snap_p0'
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"

python3 - "$RUN_DIR/snapshots/${SNAPSHOT}.json" "$TARGET" "$SNAPSHOT" <<'PY'
import json, sys
path, target, snapshot = sys.argv[1:]
with open(path, encoding='utf-8') as stream:
    record = json.load(stream)
if record.get('snapshot') != snapshot or record.get('source_database') != target or record.get('stage') != 'p0':
    raise SystemExit('SHUT0405 restore refused: the retained snapshot record is not the target p0 snapshot.')
PY

bash "$SCRIPT_DIR/guard-db.sh"
bash "$SCRIPT_DIR/stop-stack.sh" "$TARGET"
target_exists="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
snapshot_exists="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SNAPSHOT}'" | tr -d '\r\n')"
[[ "$target_exists" == 1 && "$snapshot_exists" == 1 ]] || { echo 'SHUT0405 restore refused: target or retained p0 snapshot is missing.' >&2; exit 1; }
for database in "$TARGET" "$SNAPSHOT"; do
  connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${database}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
  [[ "$connections" == 0 ]] || { echo "SHUT0405 restore refused: $connections connection(s) remain on $database." >&2; exit 1; }
done

PGDATABASE=postgres dropdb "$TARGET"
PGDATABASE=postgres createdb --template="$SNAPSHOT" "$TARGET"
bash "$SCRIPT_DIR/guard-db.sh"
migration_head="$(psql -d "$TARGET" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
counts="$(psql -d "$TARGET" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT (SELECT count(*) FROM client)||':'||(SELECT count(*) FROM site)||':'||(SELECT count(*) FROM department)||':'||(SELECT count(*) FROM person)||':'||(SELECT count(*) FROM employment_contract)||':'||(SELECT count(*) FROM pay_cycle)" | tr -d '\r\n')"
[[ "$migration_head" == 1282 && "$counts" == '0:0:0:0:0:0' ]] || { echo "SHUT0405 restore failed: migration=$migration_head business_counts=$counts." >&2; exit 1; }
printf 'SHUT0405 WORKING DATABASE RESTORED database=%s source=%s migration=%s business_counts=%s seed=p0\n' "$TARGET" "$SNAPSHOT" "$migration_head" "$counts"

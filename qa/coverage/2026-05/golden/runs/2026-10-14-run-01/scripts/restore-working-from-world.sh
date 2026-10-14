#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET='tajwal_qa_gold05_202605'
SNAPSHOT='tajwal_qa_gold05_202605_snap_world'
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"

python3 - "$RUN_DIR/snapshots/${SNAPSHOT}.json" "$TARGET" "$SNAPSHOT" <<'PY'
import json, sys
path, target, snapshot = sys.argv[1:]
with open(path, encoding='utf-8') as stream:
    record = json.load(stream)
if record.get('snapshot') != snapshot or record.get('source_database') != target or record.get('stage') != 'world':
    raise SystemExit('GOLD05 restore refused: the retained snapshot record is not the stage-1 world snapshot.')
PY

bash "$SCRIPT_DIR/guard-db.sh"
bash "$SCRIPT_DIR/stop-stack.sh" "$TARGET"
target_exists="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
snapshot_exists="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SNAPSHOT}'" | tr -d '\r\n')"
[[ "$target_exists" == 1 && "$snapshot_exists" == 1 ]] || { echo 'GOLD05 restore refused: working DB or _snap_world is missing.' >&2; exit 1; }
for database in "$TARGET" "$SNAPSHOT"; do
  connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${database}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
  [[ "$connections" == 0 ]] || { echo "GOLD05 restore refused: $connections connection(s) remain on $database." >&2; exit 1; }
done

PGDATABASE=postgres dropdb "$TARGET"
(
  . "$SCRIPT_DIR/qa-env.sh" "$TARGET"
  QA_DB_CREATE_TARGET="$TARGET" QA_DB_CREATE_TEMPLATE="$SNAPSHOT" PGDATABASE=postgres bash "$SCRIPT_DIR/guard-db.sh" --clone-from "$SNAPSHOT"
  PGDATABASE=postgres createdb --template="$SNAPSHOT" "$TARGET"
)
bash "$SCRIPT_DIR/guard-db.sh"
migration_head="$(psql -d "$TARGET" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
[[ "$migration_head" == 1282 ]] || { echo "GOLD05 restore failed: unexpected migration head $migration_head." >&2; exit 1; }
readback="$(psql -d "$TARGET" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT json_build_object('database',current_database(),'migrationHead',(SELECT max(version)::text FROM schema_migration),'persons',(SELECT count(*)::int FROM person WHERE archived_at IS NULL),'contracts',(SELECT count(*)::int FROM employment_contract),'deviceEvents',(SELECT count(*)::int FROM punch_event),'activePairs',(SELECT count(*)::int FROM punch_pair WHERE superseded_by_pair_id IS NULL),'dailySheets',(SELECT count(*)::int FROM daily_sheet),'payrollRuns',(SELECT count(*)::int FROM payroll_run),'manualLines',(SELECT count(*)::int FROM payslip_line WHERE line_type='settlement_component'))::text")"
mkdir -p "$RUN_DIR/data" "$RUN_DIR/sql"
printf '%s\n' "$readback" > "$RUN_DIR/data/stage2-world-restore-readback.json"
python3 - "$RUN_DIR/data/stage2-world-restore-readback.json" "$TARGET" <<'PY'
import json,sys
with open(sys.argv[1],encoding='utf-8') as stream: row=json.load(stream)
expected={'database':sys.argv[2],'migrationHead':'1282','persons':14,'contracts':14,'deviceEvents':0,'activePairs':0,'dailySheets':0,'payrollRuns':0,'manualLines':0}
if any(row.get(key)!=value for key,value in expected.items()): raise SystemExit(f'GOLD05 world restore readback mismatch: {row}')
PY
printf 'GOLD05 WORKING DATABASE RESTORED database=%s source=%s migration=%s persons=14 contracts=14 preimport=clean\n' "$TARGET" "$SNAPSHOT" "$migration_head"

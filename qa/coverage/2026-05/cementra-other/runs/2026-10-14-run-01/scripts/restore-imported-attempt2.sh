#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKING_DB='tajwal_qa_cemo05_202605'
SOURCE_DB='tajwal_qa_cemo05_202605_snap_imported'
. "$SCRIPT_DIR/qa-env-d3.sh" "$WORKING_DB"
bash "$SCRIPT_DIR/guard-db-d3.sh"
bash "$SCRIPT_DIR/stop-stack.sh" "$WORKING_DB"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
[[ -z "$(port_pids 3610)" && -z "$(port_pids 4783)" ]] || { echo 'Attempt2 restore refused: ports 3610/4783 are still listening.' >&2; exit 1; }
source_exists="$(PGDATABASE=postgres psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='$SOURCE_DB'" | tr -d '\r\n')"
[[ "$source_exists" == 1 ]] || { echo "Attempt2 restore refused: source snapshot $SOURCE_DB is absent." >&2; exit 1; }
source_readback="$(PGDATABASE="$SOURCE_DB" psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT json_build_object('database',current_database(),'persons',(SELECT count(*) FROM person WHERE archived_at IS NULL),'contracts',(SELECT count(*) FROM employment_contract),'events',(SELECT count(*) FROM punch_event),'pairs',(SELECT count(*) FROM punch_pair WHERE superseded_by_pair_id IS NULL),'sheets',(SELECT count(*) FROM daily_sheet),'payrollRuns',(SELECT count(*) FROM payroll_run))::text")"
python3 - "$SOURCE_DB" "$source_readback" <<'PY'
import json,sys
expected,raw=sys.argv[1:]
r=json.loads(raw)
actual=(r.get('database'),r.get('persons'),r.get('contracts'),r.get('events'),r.get('pairs'),r.get('sheets'),r.get('payrollRuns'))
want=(expected,10,12,478,239,0,0)
if actual!=want:
    raise SystemExit(f'Attempt2 source snapshot is not the accepted imported checkpoint: expected {want}, got {raw}')
PY
connections="$(PGDATABASE=postgres psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='$WORKING_DB' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "Attempt2 restore refused: $connections session(s) remain connected to $WORKING_DB." >&2; exit 1; }
target_exists="$(PGDATABASE=postgres psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='$WORKING_DB'" | tr -d '\r\n')"
if [[ "$target_exists" == 1 ]]; then PGDATABASE=postgres dropdb "$WORKING_DB"; fi
PGDATABASE=postgres createdb --template="$SOURCE_DB" "$WORKING_DB"
restored="$(PGDATABASE="$WORKING_DB" psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT json_build_object('database',current_database(),'migrationHead',(SELECT max(version)::text FROM schema_migration),'persons',(SELECT count(*) FROM person WHERE archived_at IS NULL),'contracts',(SELECT count(*) FROM employment_contract),'events',(SELECT count(*) FROM punch_event),'pairs',(SELECT count(*) FROM punch_pair WHERE superseded_by_pair_id IS NULL),'sheets',(SELECT count(*) FROM daily_sheet),'payrollRuns',(SELECT count(*) FROM payroll_run),'payslips',(SELECT count(*) FROM payslip))::text")"
[[ "$(python3 -c 'import json,sys; print(json.load(sys.stdin)["database"])' <<<"$restored")" == "$WORKING_DB" ]] || { echo "Attempt2 restored DB mismatch: $restored" >&2; exit 1; }
mkdir -p "$RUN_DIR/data" "$RUN_DIR/sql"
printf '%s\n' "$source_readback" > "$RUN_DIR/data/stage3-source-imported-snapshot.json"
printf '%s\n' "$restored" > "$RUN_DIR/data/stage3-restored-imported-database.json"
inventory="$(PGDATABASE=postgres psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT datname FROM pg_database WHERE datname LIKE 'tajwal_qa_cemo05_202605%' ORDER BY datname")"
printf '%s\n' "$inventory" > "$RUN_DIR/sql/stage3-database-inventory-after-restore.txt"
printf 'CEMO05 attempt2 restore PASS source=%s target=%s\n%s\n' "$SOURCE_DB" "$WORKING_DB" "$restored"

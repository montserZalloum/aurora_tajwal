#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
TARGET='tajwal_qa_cem05_202605'
SOURCE='tajwal_qa_cem05_202605_snap_imported'
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
[[ "$QA_EXPECTED_DB" == "$TARGET" && "$TAJWAL_E2E_EXPECTED_DB" == "$TARGET" ]] || { echo 'CEM05 restore refused: expected database mismatch.' >&2; exit 1; }
"$SCRIPT_DIR/guard-db.sh"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
[[ -z "$(port_pids "$CEM05_API_PORT")" && -z "$(port_pids "$CEM05_APP_PORT")" ]] || { echo 'CEM05 restore refused: assigned stack port occupied.' >&2; exit 1; }
export PGCONNECT_TIMEOUT=3
exists="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname IN ('$TARGET','$SOURCE')" | tr -d '\r\n')"
[[ "$exists" == 2 ]] || { echo 'CEM05 restore refused: exact working DB and imported snapshot must both exist.' >&2; exit 1; }
snapshot="$(PGDATABASE="$SOURCE" psql -d "$SOURCE" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT json_build_object('database',current_database(),'migrationHead',(SELECT max(version)::text FROM schema_migration),'persons',(SELECT count(*) FROM person WHERE archived_at IS NULL),'contracts',(SELECT count(*) FROM employment_contract),'events',(SELECT count(*) FROM punch_event),'pairs',(SELECT count(*) FROM punch_pair WHERE superseded_by_pair_id IS NULL),'attendance',(SELECT count(*) FROM attendance_record WHERE entry_date >= DATE '2026-05-01' AND entry_date < DATE '2026-06-01' AND NOT voided_by_reattribution),'sheets',(SELECT count(*) FROM daily_sheet WHERE sheet_date >= DATE '2026-05-01' AND sheet_date < DATE '2026-06-01'),'runs',(SELECT count(*) FROM payroll_run),'payslips',(SELECT count(*) FROM payslip))::text" | tr -d '\r\n')"
python3 - "$snapshot" <<'PY'
import json, sys
value = json.loads(sys.argv[1])
expected = {'database': 'tajwal_qa_cem05_202605_snap_imported', 'migrationHead': '1280', 'persons': 60, 'contracts': 60, 'events': 2208, 'pairs': 1104, 'attendance': 1104, 'sheets': 0, 'runs': 0, 'payslips': 0}
if value != expected:
    raise SystemExit(f'CEM05 restore refused: imported snapshot mismatch: {value}')
PY
connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='$TARGET'" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "CEM05 restore refused: $connections connection(s) still use the exact working DB." >&2; exit 1; }
printf 'CEM05 restore preflight PASS target=%s source=%s active_target_connections=%s snapshot=%s\n' "$TARGET" "$SOURCE" "$connections" "$snapshot"
PGDATABASE=postgres dropdb --maintenance-db=postgres "$TARGET"
PGDATABASE=postgres createdb --maintenance-db=postgres --template="$SOURCE" "$TARGET"
"$SCRIPT_DIR/guard-db.sh"
restored="$(psql -d "$TARGET" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT json_build_object('database',current_database(),'migrationHead',(SELECT max(version)::text FROM schema_migration),'persons',(SELECT count(*) FROM person WHERE archived_at IS NULL),'contracts',(SELECT count(*) FROM employment_contract),'events',(SELECT count(*) FROM punch_event),'pairs',(SELECT count(*) FROM punch_pair WHERE superseded_by_pair_id IS NULL),'attendance',(SELECT count(*) FROM attendance_record WHERE entry_date >= DATE '2026-05-01' AND entry_date < DATE '2026-06-01' AND NOT voided_by_reattribution),'sheets',(SELECT count(*) FROM daily_sheet WHERE sheet_date >= DATE '2026-05-01' AND sheet_date < DATE '2026-06-01'),'runs',(SELECT count(*) FROM payroll_run),'payslips',(SELECT count(*) FROM payslip))::text" | tr -d '\r\n')"
python3 - "$restored" <<'PY'
import json, sys
value = json.loads(sys.argv[1])
expected = {'database': 'tajwal_qa_cem05_202605', 'migrationHead': '1280', 'persons': 60, 'contracts': 60, 'events': 2208, 'pairs': 1104, 'attendance': 1104, 'sheets': 0, 'runs': 0, 'payslips': 0}
if value != expected:
    raise SystemExit(f'CEM05 restore verification failed: {value}')
PY
mkdir -p "$RUN_DIR/data"
printf '%s\n' "$restored" > "$RUN_DIR/data/stage3-cem05-restore-from-imported.json"
printf 'CEM05 RESTORE PASS target=%s source=%s\n' "$TARGET" "$SOURCE"

#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
WORKING_DB='tajwal_qa_maint05_202605'
STAGE="${1:-}"
case "$STAGE" in world2|imported|sheets_approved|computed|computed_r2) ;; *) echo 'Usage: bash stage2-snapshot-maint05.sh world2|imported|sheets_approved|computed|computed_r2' >&2; exit 2 ;; esac
SNAPSHOT="${WORKING_DB}_snap_${STAGE}"
. "$SCRIPT_DIR/qa-env.sh" "$WORKING_DB"
bash "$SCRIPT_DIR/guard-db.sh" --api --app
bash "$SCRIPT_DIR/stop-stack.sh" "$WORKING_DB"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
[[ -z "$(port_pids "$MAINT05_API_PORT")" && -z "$(port_pids "$MAINT05_APP_PORT")" ]] || { echo "MAINT05 $STAGE snapshot refused: dedicated listener remains." >&2; exit 1; }
connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${WORKING_DB}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "MAINT05 $STAGE snapshot refused: $connections working DB connection(s) remain." >&2; exit 1; }
existing="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SNAPSHOT}'" | tr -d '\r\n')"
[[ "$existing" == 0 ]] || { echo "$SNAPSHOT already exists; stage snapshots are immutable." >&2; exit 1; }
(
  . "$SCRIPT_DIR/qa-env.sh" "$SNAPSHOT"
  QA_DB_CREATE_TARGET="$SNAPSHOT" QA_DB_CREATE_TEMPLATE="$WORKING_DB" PGDATABASE=postgres bash "$SCRIPT_DIR/guard-db.sh" --clone-from "$WORKING_DB"
  PGDATABASE=postgres createdb --template="$WORKING_DB" "$SNAPSHOT"
)
readback="$(PGDATABASE="$SNAPSHOT" psql -d "$SNAPSHOT" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT json_build_object(
  'database',current_database(),'stage','${STAGE}','migrationHead',(SELECT max(version)::text FROM schema_migration),
  'persons',(SELECT count(*) FROM person WHERE archived_at IS NULL),'contracts',(SELECT count(*) FROM employment_contract),
  'deviceEvents',(SELECT count(*) FROM punch_event),'activePairs',(SELECT count(*) FROM punch_pair WHERE superseded_by_pair_id IS NULL),
  'importBatches',(SELECT count(*) FROM import_batch),'openMayQueueItems',(SELECT count(*) FROM review_queue_item WHERE status='open' AND period='2026-05'),
  'maySheets',(SELECT count(*) FROM daily_sheet WHERE sheet_date>=DATE '2026-05-01' AND sheet_date<DATE '2026-06-01'),
  'completedMaySheets',(SELECT count(*) FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
    WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),
  'openMaySheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ds.status='open'),
  'openMaySheetsWithoutActions',(SELECT count(*) FROM daily_sheet ds WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'
    AND ds.status='open' AND NOT EXISTS (SELECT 1 FROM approval_action aa WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id)),
  'mayPayrollRuns',(SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-05'),
  'mayPayslips',(SELECT count(*) FROM payslip WHERE period_ref='2026-05'),
  'settlementLines',(SELECT count(*) FROM payslip ps JOIN payslip_line pl ON pl.payslip_id=ps.id WHERE ps.period_ref='2026-05' AND pl.line_type='settlement_component'),
  'sickRequests',(SELECT count(*) FROM leave_request lr JOIN leave_type lt ON lt.id=lr.leave_type_id WHERE lt.name_ar='إجازة مرضية' AND lr.from_date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'),
  'approvedSickRequests',(SELECT count(*) FROM leave_request lr JOIN leave_type lt ON lt.id=lr.leave_type_id WHERE lt.name_ar='إجازة مرضية' AND lr.status='approved' AND lr.from_date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31'),
  'sickOpeningRows',(SELECT count(*) FROM leave_balance lb JOIN leave_type lt ON lt.id=lb.leave_type_id WHERE lt.name_ar='إجازة مرضية' AND lb.source='opening' AND lb.as_of=DATE '2026-01-01')
)::text")"
python3 - "$readback" "$SNAPSHOT" "$STAGE" <<'PY'
import json,sys
row=json.loads(sys.argv[1]); snapshot,stage=sys.argv[2:]
if row.get('database')!=snapshot or row.get('migrationHead')!='1282' or row.get('persons')!=42 or row.get('contracts')!=42:
    raise SystemExit(f'MAINT05 snapshot readback mismatch: {row}')
if stage=='world2' and (row.get('deviceEvents')!=0 or row.get('activePairs')!=0 or row.get('importBatches')!=0 or row.get('maySheets')!=0 or row.get('mayPayrollRuns')!=0 or row.get('mayPayslips')!=0 or row.get('sickRequests')!=18 or row.get('approvedSickRequests')!=18 or row.get('sickOpeningRows')!=4):
    raise SystemExit(f'MAINT05 world2 checkpoint mismatch: {row}')
if stage=='imported' and (row.get('deviceEvents')!=1904 or row.get('activePairs')!=952 or row.get('maySheets')!=0 or row.get('mayPayrollRuns')!=0):
    raise SystemExit(f'MAINT05 imported checkpoint mismatch: {row}')
if stage=='sheets_approved' and (row.get('maySheets')!=31 or row.get('completedMaySheets')!=29 or row.get('openMaySheets')!=2 or row.get('openMaySheetsWithoutActions')!=2):
    raise SystemExit(f'MAINT05 approved-sheet checkpoint mismatch: {row}')
if stage in ('computed','computed_r2') and (row.get('mayPayrollRuns',0)<1 or row.get('mayPayslips',0)<42):
    raise SystemExit(f'MAINT05 computed checkpoint mismatch: {row}')
PY
mkdir -p "$RUN_DIR/snapshots" "$RUN_DIR/sql"
printf '%s\n' "$readback" > "$RUN_DIR/snapshots/${SNAPSHOT}.readback.json"
if [[ "$STAGE" == world2 ]]; then
  cd "$WORKTREE"
  QA_EXPECTED_DB="$SNAPSHOT" bash "$SCRIPT_DIR/qa-run-guarded.sh" pnpm -C tools/e2e exec tsx --tsconfig "$WORKTREE/api/tsconfig.json" "$SCRIPT_DIR/stage2-readback-world2-maint05.ts" world2
fi
python3 - "$RUN_DIR/snapshots/${SNAPSHOT}.json" "$STAGE" "$WORKING_DB" "$SNAPSHOT" "$WORKTREE" <<'PY'
import json,subprocess,sys
from datetime import datetime,timezone
output,stage,source,snapshot,worktree=sys.argv[1:]
rev=subprocess.run(['git','-C',worktree,'rev-parse','HEAD'],capture_output=True,text=True,check=True).stdout.strip()
with open(output,'w',encoding='utf-8') as stream:
    json.dump({'snapshot':snapshot,'stage':stage,'source_database':source,'git_rev':rev,'created_at_utc':datetime.now(timezone.utc).isoformat(),
      'readback':f'snapshots/{snapshot}.readback.json','world_readback':'system/world2.json' if stage=='world2' else None},stream,ensure_ascii=False,indent=2)
    stream.write('\n')
PY
inventory="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT datname FROM pg_database WHERE datname IN
  ('tajwal_qa_maint05_202605','tajwal_qa_maint05_202605_snap_p0','tajwal_qa_maint05_202605_snap_world',
   'tajwal_qa_maint05_202605_snap_world2','tajwal_qa_maint05_202605_snap_imported','tajwal_qa_maint05_202605_snap_sheets_approved',
   'tajwal_qa_maint05_202605_snap_computed','tajwal_qa_maint05_202605_snap_computed_r2') ORDER BY datname")"
printf '%s\n' "$inventory" > "$RUN_DIR/sql/stage2-database-inventory-after-${STAGE}.txt"
printf 'MAINT05 stage2 snapshot PASS stage=%s database=%s source=%s\n%s\n' "$STAGE" "$SNAPSHOT" "$WORKING_DB" "$readback"

#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
WORKING_DB='tajwal_qa_gold05_202605'
STAGE="${1:-}"
case "$STAGE" in imported|sheets_approved|computed|computed_r2) ;; *) echo 'Usage: bash stage2-snapshot-gold05.sh imported|sheets_approved|computed|computed_r2' >&2; exit 2 ;; esac
SNAPSHOT="${WORKING_DB}_snap_${STAGE}"
. "$SCRIPT_DIR/qa-env.sh" "$WORKING_DB"
bash "$SCRIPT_DIR/guard-db.sh" --api --app
bash "$SCRIPT_DIR/stop-stack.sh" "$WORKING_DB"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
[[ -z "$(port_pids "$GOLD05_API_PORT")" && -z "$(port_pids "$GOLD05_APP_PORT")" ]] || { echo "GOLD05 $STAGE snapshot refused: a dedicated listener remains." >&2; exit 1; }
connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${WORKING_DB}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "GOLD05 $STAGE snapshot refused: $connections working DB connection(s) remain." >&2; exit 1; }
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
  'openMayQueueItems',(SELECT count(*) FROM review_queue_item WHERE status='open' AND period='2026-05'),
  'maySheets',(SELECT count(*) FROM daily_sheet WHERE sheet_date>=DATE '2026-05-01' AND sheet_date<DATE '2026-06-01'),
  'completedMaySheets',(SELECT count(*) FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
    WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),
  'mayPayrollRuns',(SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-05'),
  'mayPayslips',(SELECT count(*) FROM payslip ps WHERE ps.period_ref='2026-05'),
  'settlementLines',(SELECT count(*) FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id WHERE ps.period_ref='2026-05' AND pl.line_type='settlement_component')
)::text")"
python3 - "$readback" "$SNAPSHOT" <<'PY'
import json,sys
row=json.loads(sys.argv[1]); snapshot=sys.argv[2]
if row.get('database')!=snapshot or row.get('migrationHead')!='1282' or row.get('persons')!=14 or row.get('contracts')!=14:
    raise SystemExit(f'GOLD05 snapshot readback mismatch: {row}')
if row.get('stage')=='imported' and (row.get('deviceEvents')!=556 or row.get('activePairs')!=278 or row.get('maySheets')!=0):
    raise SystemExit(f'GOLD05 imported checkpoint mismatch: {row}')
if row.get('stage')=='sheets_approved' and (row.get('maySheets')!=31 or row.get('completedMaySheets')!=31):
    raise SystemExit(f'GOLD05 approved-sheet checkpoint mismatch: {row}')
if row.get('stage') in ('computed','computed_r2') and (row.get('mayPayrollRuns')<1 or row.get('mayPayslips')<14):
    raise SystemExit(f'GOLD05 computed checkpoint mismatch: {row}')
PY
mkdir -p "$RUN_DIR/snapshots" "$RUN_DIR/sql"
printf '%s\n' "$readback" > "$RUN_DIR/snapshots/${SNAPSHOT}.readback.json"
python3 - "$RUN_DIR/snapshots/${SNAPSHOT}.json" "$STAGE" "$WORKING_DB" "$SNAPSHOT" "$WORKTREE" <<'PY'
import json,subprocess,sys
from datetime import datetime,timezone
output,stage,source,snapshot,worktree=sys.argv[1:]
rev=subprocess.run(['git','-C',worktree,'rev-parse','HEAD'],capture_output=True,text=True,check=True).stdout.strip()
with open(output,'w',encoding='utf-8') as stream:
    json.dump({'snapshot':snapshot,'stage':stage,'source_database':source,'git_rev':rev,'created_at_utc':datetime.now(timezone.utc).isoformat(),
      'readback':f'snapshots/{snapshot}.readback.json'},stream,ensure_ascii=False,indent=2)
    stream.write('\n')
PY
inventory="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT datname FROM pg_database WHERE datname IN
  ('tajwal_qa_gold05_202605','tajwal_qa_gold05_202605_snap_p0','tajwal_qa_gold05_202605_snap_world',
   'tajwal_qa_gold05_202605_snap_imported','tajwal_qa_gold05_202605_snap_sheets_approved',
   'tajwal_qa_gold05_202605_snap_computed','tajwal_qa_gold05_202605_snap_computed_r2') ORDER BY datname")"
printf '%s\n' "$inventory" > "$RUN_DIR/sql/stage2-database-inventory-after-${STAGE}.txt"
printf 'GOLD05 stage2 snapshot PASS stage=%s database=%s source=%s\n%s\n' "$STAGE" "$SNAPSHOT" "$WORKING_DB" "$readback"

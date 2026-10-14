#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
WORKING_DB='tajwal_qa_cemo05_202605'
STAGE="${1:-}"
case "$STAGE" in sheets_approved|computed_r2) ;; *) echo 'Usage: bash snapshot-stage3-cemo05.sh sheets_approved|computed_r2' >&2; exit 2 ;; esac
SNAPSHOT="${WORKING_DB}_snap_${STAGE}"
. "$SCRIPT_DIR/qa-env-d3.sh" "$WORKING_DB"
 bash "$SCRIPT_DIR/guard-db-d3.sh"
bash "$SCRIPT_DIR/guard-db.sh" --api --app
bash "$SCRIPT_DIR/stop-stack.sh" "$WORKING_DB"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
[[ -z "$(port_pids "$CEMO05_API_PORT")" && -z "$(port_pids "$CEMO05_APP_PORT")" ]] || { echo "CEMO05 $STAGE snapshot refused: a dedicated listener remains." >&2; exit 1; }
connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${WORKING_DB}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "CEMO05 $STAGE snapshot refused: $connections working DB connection(s) remain." >&2; exit 1; }
existing="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SNAPSHOT}'" | tr -d '\r\n')"
[[ "$existing" == 0 ]] || { echo "$SNAPSHOT already exists; stage snapshots are immutable." >&2; exit 1; }
python3 - "$WORKING_DB" "$SNAPSHOT" "$STAGE" <<'PY'
import os,sys
from urllib.parse import urlsplit,unquote
source,target,stage=sys.argv[1:]
allowed={f'tajwal_qa_cemo05_202605_snap_{x}' for x in ('sheets_approved','computed_r2')}
if source!='tajwal_qa_cemo05_202605' or target not in allowed or stage not in ('sheets_approved','computed_r2'):
    raise SystemExit('CEMO05 snapshot guard FAILED: source/target is not an exact stage3 name')
if os.environ.get('QA_EXPECTED_DB')!=source or os.environ.get('TAJWAL_E2E_EXPECTED_DB')!=source:
    raise SystemExit('CEMO05 snapshot guard FAILED: QA environment does not target the working DB')
for name,value in os.environ.items():
    if name=='DATABASE_URL' or name.endswith('_DATABASE_URL'):
        if value.startswith(('postgres://','postgresql://')) and unquote(urlsplit(value).path.lstrip('/').split('/',1)[0])!=source:
            raise SystemExit(f'CEMO05 snapshot guard FAILED: {name} points away from the working DB')
PY
preclone="$(PGDATABASE="$WORKING_DB" psql -d "$WORKING_DB" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT json_build_object('database',current_database(),'sheets',(SELECT count(*) FROM daily_sheet WHERE sheet_date>=DATE '2026-05-01' AND sheet_date<DATE '2026-06-01'),'completed',(SELECT count(*) FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),'runs',(SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-05'),'slips',(SELECT count(*) FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-05'))::text")"
python3 - "$STAGE" "$preclone" <<'PY'
import json,sys
stage,raw=sys.argv[1:]
r=json.loads(raw)
expected=(31,31,0,0) if stage=='sheets_approved' else (31,31,1,12)
actual=(r.get('sheets'),r.get('completed'),r.get('runs'),r.get('slips'))
if r.get('database')!='tajwal_qa_cemo05_202605' or actual!=expected:
    raise SystemExit(f'CEMO05 stage3 snapshot refused: expected sheets/completed/runs/slips={expected}, got {raw}')
PY
PGDATABASE=postgres createdb --template="$WORKING_DB" "$SNAPSHOT"
readback="$(PGDATABASE="$SNAPSHOT" psql -d "$SNAPSHOT" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT json_build_object(
  'database',current_database(),'stage','${STAGE}','migrationHead',(SELECT max(version)::text FROM schema_migration),
  'persons',(SELECT count(*) FROM person WHERE archived_at IS NULL),'contracts',(SELECT count(*) FROM employment_contract),
  'deviceEvents',(SELECT count(*) FROM punch_event),'activePairs',(SELECT count(*) FROM punch_pair WHERE superseded_by_pair_id IS NULL),
  'maySheets',(SELECT count(*) FROM daily_sheet WHERE sheet_date>=DATE '2026-05-01' AND sheet_date<DATE '2026-06-01'),
  'completedMaySheets',(SELECT count(*) FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
    WHERE ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),
  'mayPayrollRuns',(SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-05'),
  'mayPayslips',(SELECT count(*) FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-05')
)::text")"
snapshot_db="$(python3 -c 'import json,sys;print(json.load(sys.stdin)["database"])' <<<"$readback")"
[[ "$snapshot_db" == "$SNAPSHOT" ]] || { echo "Snapshot readback mismatch: $readback" >&2; exit 1; }
mkdir -p "$RUN_DIR/snapshots" "$RUN_DIR/sql"
printf '%s\n' "$readback" >"$RUN_DIR/snapshots/${SNAPSHOT}.readback.json"
python3 - "$RUN_DIR/snapshots/${SNAPSHOT}.json" "$STAGE" "$WORKING_DB" "$SNAPSHOT" "$WORKTREE" <<'PY'
import json,subprocess,sys
from datetime import datetime,timezone
output,stage,source,snapshot,worktree=sys.argv[1:]
rev=subprocess.run(['git','-C',worktree,'rev-parse','HEAD'],capture_output=True,text=True,check=True).stdout.strip()
with open(output,'w',encoding='utf-8') as f:
    json.dump({'snapshot':snapshot,'stage':stage,'source_database':source,'git_rev':rev,'created_at_utc':datetime.now(timezone.utc).isoformat(),
      'readback':f'snapshots/{snapshot}.readback.json'},f,ensure_ascii=False,indent=2)
    f.write('\n')
PY
inventory="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT datname FROM pg_database WHERE datname LIKE 'tajwal_qa_cemo05_202605%' ORDER BY datname")"
printf '%s\n' "$inventory" >"$RUN_DIR/sql/stage3-database-inventory-after-${STAGE}.txt"
printf 'CEMO05 stage3 snapshot PASS stage=%s database=%s source=%s\n%s\n' "$STAGE" "$SNAPSHOT" "$WORKING_DB" "$readback"

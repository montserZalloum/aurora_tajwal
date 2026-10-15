#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
SOURCE='tajwal_qa_shut0405_202605'
STAGE="${1:-}"
case "$STAGE" in
  sheets_r3|settled_r3) ;;
  *) echo 'SHUT0405 stage-3 snapshot refused: use one exact stage name.' >&2; exit 2 ;;
esac
TARGET="${SOURCE}_snap_${STAGE}"
RECORD="$RUN_DIR/snapshots/${TARGET}.json"
[[ ! -e "$RECORD" ]] || { echo "SHUT0405 snapshot refused: $RECORD already exists." >&2; exit 1; }

# First stop only the API/app PIDs recorded by this lane, then clone an exact named DB.
. "$SCRIPT_DIR/qa-env.sh" "$SOURCE"
bash "$SCRIPT_DIR/guard-db.sh"
bash "$SCRIPT_DIR/stop-stack.sh" "$SOURCE"
[[ ! -e "$RECORD" ]] || { echo "SHUT0405 snapshot refused: $RECORD already exists." >&2; exit 1; }

. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
QA_DB_CREATE_TARGET="$TARGET" QA_DB_CREATE_TEMPLATE="$SOURCE" PGDATABASE=postgres \
  bash "$SCRIPT_DIR/guard-db.sh" --clone-from "$SOURCE"
target_exists="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
source_exists="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SOURCE}'" | tr -d '\r\n')"
connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${SOURCE}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
[[ "$target_exists" == 0 && "$source_exists" == 1 && "$connections" == 0 ]] || {
  echo "SHUT0405 snapshot refused: target=$target_exists source=$source_exists source_connections=$connections." >&2
  exit 1
}
PGDATABASE=postgres createdb --template="$SOURCE" "$TARGET"
bash "$SCRIPT_DIR/guard-db.sh"

readback="$(psql -d "$TARGET" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT json_build_object(
  'database',current_database(),
  'people',(SELECT count(*)::int FROM person WHERE archived_at IS NULL),
  'contractRows',(SELECT count(*)::int FROM employment_contract),
  'participants',(SELECT count(*)::int FROM pay_cycle_participation WHERE pay_cycle_id=(SELECT id FROM pay_cycle WHERE period_start=DATE '2026-04-13' AND period_end=DATE '2026-05-17' ORDER BY created_at DESC LIMIT 1)),
  'deviceEvents',(SELECT count(*)::int FROM punch_event WHERE device_serial='SHUT0405-BIO-01'),
  'activePairs',(SELECT count(*)::int FROM punch_pair pp JOIN import_batch ib ON ib.id=pp.import_batch_id JOIN device d ON d.id=ib.device_id
    WHERE d.serial='SHUT0405-BIO-01' AND pp.superseded_by_pair_id IS NULL),
  'importBatches',(SELECT count(*)::int FROM import_batch ib JOIN device d ON d.id=ib.device_id
    WHERE d.serial='SHUT0405-BIO-01' AND ib.source_file_name IN ('SHUT-2026-04_05-SYNTHETIC-2p.xlsx','SHUT-2026-04_05-SYNTHETIC.xlsx')),
  'queueOpen',(SELECT count(*)::int FROM review_queue_item WHERE site_id=(SELECT site_id FROM device WHERE serial='SHUT0405-BIO-01' AND retired_at IS NULL LIMIT 1) AND status='open'),
  'sheets',(SELECT count(*)::int FROM daily_sheet WHERE site_id=(SELECT site_id FROM device WHERE serial='SHUT0405-BIO-01' AND retired_at IS NULL LIMIT 1)
    AND sheet_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17'),
  'completedSheets',(SELECT count(*)::int FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
    WHERE ds.site_id=(SELECT site_id FROM device WHERE serial='SHUT0405-BIO-01' AND retired_at IS NULL LIMIT 1)
      AND ds.sheet_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17' AND ai.state='completed'),
  'openSheets',(SELECT count(*)::int FROM daily_sheet ds WHERE ds.site_id=(SELECT site_id FROM device WHERE serial='SHUT0405-BIO-01' AND retired_at IS NULL LIMIT 1)
    AND ds.sheet_date BETWEEN DATE '2026-04-13' AND DATE '2026-05-17' AND ds.status='open'),
  'cycleRuns',(SELECT count(*)::int FROM payroll_run WHERE pay_cycle_id=(SELECT id FROM pay_cycle WHERE period_start=DATE '2026-04-13' AND period_end=DATE '2026-05-17' ORDER BY created_at DESC LIMIT 1)),
  'cyclePayslips',(SELECT count(*)::int FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id
    WHERE r.pay_cycle_id=(SELECT id FROM pay_cycle WHERE period_start=DATE '2026-04-13' AND period_end=DATE '2026-05-17' ORDER BY created_at DESC LIMIT 1)),
  'cycleSettlements',(SELECT count(*)::int FROM settlement WHERE pay_cycle_id=(SELECT id FROM pay_cycle WHERE period_start=DATE '2026-04-13' AND period_end=DATE '2026-05-17' ORDER BY created_at DESC LIMIT 1))
)::text")"
schema_sha="$(PGDATABASE="$TARGET" pg_dump --schema-only --no-owner --no-privileges "$TARGET" | shasum -a 256 | awk '{print $1}')"
mkdir -p "$RUN_DIR/snapshots" "$RUN_DIR/sql"
printf '%s\n' "$readback" > "$RUN_DIR/snapshots/${TARGET}.readback.json"
python3 - "$RECORD" "$STAGE" "$SOURCE" "$TARGET" "$schema_sha" "$readback" "$WORKTREE" <<'PY'
import json, subprocess, sys
from datetime import datetime, timezone
record, stage, source, target, schema_sha, readback, worktree = sys.argv[1:]
row = json.loads(readback)
if row.get('database') != target:
    raise SystemExit(f'SHUT0405 snapshot database mismatch: {row}')
revision = subprocess.run(['git', '-C', worktree, 'rev-parse', 'HEAD'], check=True, capture_output=True, text=True).stdout.strip()
with open(record, 'x', encoding='utf-8') as stream:
    json.dump({'snapshot': target, 'stage': stage, 'source_database': source, 'git_rev': revision,
      'created_at_utc': datetime.now(timezone.utc).isoformat(), 'schema_sha256': schema_sha,
      'readback': f'snapshots/{target}.readback.json', 'counts': row,
      'method': 'createdb --template from the stopped guarded working database after checking zero source connections'},
      stream, ensure_ascii=False, indent=2)
    stream.write('\n')
PY
inventory="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT datname FROM pg_database WHERE datname IN
  ('tajwal_qa_shut0405_202605','tajwal_qa_shut0405_202605_snap_p0','tajwal_qa_shut0405_202605_snap_org','tajwal_qa_shut0405_202605_snap_world',
   'tajwal_qa_shut0405_202605_snap_imported','tajwal_qa_shut0405_202605_snap_sheets_approved','tajwal_qa_shut0405_202605_snap_computed',
   'tajwal_qa_shut0405_202605_snap_computed_r2','tajwal_qa_shut0405_202605_snap_settled','tajwal_qa_shut0405_202605_snap_sheets_r3',
   'tajwal_qa_shut0405_202605_snap_settled_r3') ORDER BY datname")"
printf '%s\n' "$inventory" > "$RUN_DIR/sql/stage3-database-inventory-after-${STAGE}.txt"
printf 'SHUT0405 stage-3 snapshot PASS stage=%s database=%s source=%s\n%s\n' "$STAGE" "$TARGET" "$SOURCE" "$readback"

#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
WORKING_DB='tajwal_qa_cem05_202605'
STAGE="${1:-}"
case "$STAGE" in
  sheets_approved_r2|computed_r2|computed_r2_seq2) ;;
  *) echo 'Usage: bash snapshot-stage3-cem05.sh sheets_approved_r2|computed_r2|computed_r2_seq2' >&2; exit 2 ;;
esac
SNAPSHOT="${WORKING_DB}_snap_${STAGE}"

. "$SCRIPT_DIR/qa-env.sh" "$WORKING_DB"
"$SCRIPT_DIR/guard-db.sh" --api --app
"$SCRIPT_DIR/stop-stack.sh" "$WORKING_DB"

port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
[[ -z "$(port_pids "$CEM05_API_PORT")" && -z "$(port_pids "$CEM05_APP_PORT")" ]] || {
  echo "CEM05 $STAGE snapshot refused: API 3600 or app 4773 remains occupied after owned-stack stop." >&2
  exit 1
}
connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${WORKING_DB}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "CEM05 $STAGE snapshot refused: $connections working-database connection(s) remain open." >&2; exit 1; }
existing="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SNAPSHOT}'" | tr -d '\r\n')"
[[ "$existing" == 0 ]] || { echo "$SNAPSHOT already exists; CEM05 snapshots are immutable." >&2; exit 1; }

(
  . "$SCRIPT_DIR/qa-env.sh" "$SNAPSHOT"
  QA_DB_CREATE_TARGET="$SNAPSHOT" QA_DB_CREATE_TEMPLATE="$WORKING_DB" PGDATABASE=postgres "$SCRIPT_DIR/guard-db.sh" --clone-from "$WORKING_DB"
  PGDATABASE=postgres createdb --template="$WORKING_DB" "$SNAPSHOT"
)
(
  . "$SCRIPT_DIR/qa-env.sh" "$SNAPSHOT"
  "$SCRIPT_DIR/guard-db.sh"
  readback="$(PGDATABASE="$SNAPSHOT" psql -d "$SNAPSHOT" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT json_build_object(
    'database',current_database(),'stage','${STAGE}',
    'migrationHead',(SELECT max(version)::text FROM schema_migration),
    'persons',(SELECT count(*) FROM person WHERE archived_at IS NULL),
    'contracts',(SELECT count(*) FROM employment_contract),
    'activeContracts',(SELECT count(*) FROM employment_contract WHERE status='active'),
    'deviceEvents',(SELECT count(*) FROM punch_event),
    'activePairs',(SELECT count(*) FROM punch_pair WHERE superseded_by_pair_id IS NULL),
    'mayAttendance',(SELECT count(*) FROM attendance_record WHERE entry_date >= DATE '2026-05-01' AND entry_date < DATE '2026-06-01' AND NOT voided_by_reattribution),
    'maySheets',(SELECT count(*) FROM daily_sheet WHERE sheet_date >= DATE '2026-05-01' AND sheet_date < DATE '2026-06-01'),
    'payrollRuns',(SELECT count(*) FROM payroll_run)
  )::text")"
  [[ "$(python3 -c 'import json,sys;print(json.load(sys.stdin)["database"])' <<<"$readback")" == "$SNAPSHOT" ]] || {
    echo "Snapshot readback database mismatch for $SNAPSHOT." >&2
    exit 1
  }
  mkdir -p "$RUN_DIR/snapshots"
  printf '%s\n' "$readback" > "$RUN_DIR/snapshots/${SNAPSHOT}.readback.json"
)
python3 - "$RUN_DIR/snapshots/${SNAPSHOT}.json" "$STAGE" "$WORKING_DB" "$SNAPSHOT" "$WORKTREE" <<'PY'
import json, subprocess, sys
from datetime import datetime, timezone

path, stage, source, snapshot, worktree = sys.argv[1:]
rev = subprocess.run(['git', '-C', worktree, 'rev-parse', 'HEAD'], capture_output=True, text=True, check=True).stdout.strip()
with open(path, 'w', encoding='utf-8') as stream:
    json.dump({'snapshot': snapshot, 'stage': stage, 'source_database': source, 'git_rev': rev,
               'created_at_utc': datetime.now(timezone.utc).isoformat(),
               'readback': f'snapshots/{snapshot}.readback.json'}, stream, ensure_ascii=False, indent=2)
    stream.write('\n')
PY
printf 'CEM05 STAGE3 SNAPSHOT PASS stage=%s database=%s source=%s api_port=%s app_port=%s\n' "$STAGE" "$SNAPSHOT" "$WORKING_DB" "$CEM05_API_PORT" "$CEM05_APP_PORT"

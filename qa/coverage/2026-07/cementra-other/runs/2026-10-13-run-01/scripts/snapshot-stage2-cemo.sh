#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
WORKING_DB='tajwal_qa_cemo_202607'
STAGE="${1:-}"
case "$STAGE" in
  imported|sheets_approved|computed) ;;
  *) echo 'Usage: bash snapshot-stage2-cemo.sh imported|sheets_approved|computed' >&2; exit 2 ;;
esac
SNAPSHOT="${WORKING_DB}_snap_${STAGE}"

. "$SCRIPT_DIR/qa-env.sh" "$WORKING_DB"
"$SCRIPT_DIR/guard-db.sh" --api --app
"$SCRIPT_DIR/stop-stack.sh" "$WORKING_DB"

port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
[[ -z "$(port_pids "$CEMO_API_PORT")" && -z "$(port_pids "$CEMO_APP_PORT")" ]] || {
  echo "CEMO $STAGE snapshot refused: API 3590 or app 4763 remains occupied after the owned stack stop." >&2
  exit 1
}
connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${WORKING_DB}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "CEMO $STAGE snapshot refused: $connections working-database connection(s) remain open." >&2; exit 1; }
existing="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SNAPSHOT}'" | tr -d '\r\n')"
[[ "$existing" == 0 ]] || { echo "$SNAPSHOT already exists; CEMO snapshots are immutable." >&2; exit 1; }

(
  . "$SCRIPT_DIR/qa-env.sh" "$SNAPSHOT"
  QA_DB_CREATE_TARGET="$SNAPSHOT" QA_DB_CREATE_TEMPLATE="$WORKING_DB" PGDATABASE=postgres "$SCRIPT_DIR/guard-db.sh" --clone-from "$WORKING_DB"
  PGDATABASE=postgres createdb --template="$WORKING_DB" "$SNAPSHOT"
)
(
  . "$SCRIPT_DIR/qa-env.sh" "$SNAPSHOT"
  "$SCRIPT_DIR/guard-db.sh"
  snapshot_db="$(PGDATABASE="$SNAPSHOT" psql -d "$SNAPSHOT" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_database()')"
  [[ "$snapshot_db" == "$SNAPSHOT" ]] || { echo "CEMO snapshot database readback mismatch: $snapshot_db" >&2; exit 1; }
  device_serial="$(python3 - "$RUN_DIR/data/stage1-cemo-device-readback.json" <<'PY'
import json, sys
print(json.load(open(sys.argv[1], encoding='utf-8'))['device']['serial'])
PY
)"
  counts="$(PGDATABASE="$SNAPSHOT" psql -d "$SNAPSHOT" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT json_build_object('database',current_database(),'deviceSerial','${device_serial}','deviceEvents',(SELECT count(*) FROM punch_event WHERE device_serial='${device_serial}'),'activePairs',(SELECT count(*) FROM punch_pair pp JOIN import_batch ib ON ib.id=pp.import_batch_id JOIN device d ON d.id=ib.device_id WHERE d.serial='${device_serial}' AND pp.superseded_by_pair_id IS NULL),'openJulyQueue',(SELECT count(*) FROM review_queue_item WHERE period='2026-07' AND status='open'))::text")"
  mkdir -p "$RUN_DIR/snapshots"
  printf '%s\n' "$counts" > "$RUN_DIR/snapshots/${SNAPSHOT}.readback.json"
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

printf 'CEMO STAGE2 SNAPSHOT PASS stage=%s database=%s source=%s api_port=%s app_port=%s\n' "$STAGE" "$SNAPSHOT" "$WORKING_DB" "$CEMO_API_PORT" "$CEMO_APP_PORT"

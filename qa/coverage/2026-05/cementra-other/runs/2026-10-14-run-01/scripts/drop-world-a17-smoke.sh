#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
SOURCE='tajwal_qa_cemo05_202605_snap_world'
TARGET='tajwal_qa_cemo05_202605_snap_smoke_actions'
. "$SCRIPT_DIR/qa-env-d2.sh" "$TARGET"
bash "$SCRIPT_DIR/guard-db-d2.sh"
python3 - "$RUN_DIR/data/stage2-cemo05-a17-smoke-clone.json" "$SOURCE" "$TARGET" <<'PY'
import json,sys
path,source,target=sys.argv[1:]
with open(path,encoding='utf-8') as f: record=json.load(f)
if record.get('stage')!='stage2-a17-action-smoke' or record.get('source_database')!=source or record.get('target_database')!=target:
    raise SystemExit('CEMO05 A-17 smoke drop refused: run-created clone record does not match the exact clone')
PY
bash "$SCRIPT_DIR/stop-stack.sh" "$TARGET"
connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${TARGET}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "CEMO05 A-17 smoke drop refused: $connections clone connections remain." >&2; exit 1; }
QA_DB_DROP_TARGET="$TARGET" QA_DB_DROP_REASON='action-smoke-complete' PGDATABASE=postgres bash "$SCRIPT_DIR/guard-db.sh" --drop
PGDATABASE=postgres dropdb "$TARGET"
remaining="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
[[ "$remaining" == 0 ]] || { echo 'CEMO05 A-17 smoke drop failed: exact clone still exists.' >&2; exit 1; }
python3 - "$RUN_DIR/data/stage2-cemo05-a17-smoke-clone.json" <<'PY'
import json,sys
from datetime import datetime,timezone
path=sys.argv[1]
with open(path,encoding='utf-8') as f: record=json.load(f)
record['dropped_at_utc']=datetime.now(timezone.utc).isoformat()
with open(path,'w',encoding='utf-8') as f:
    json.dump(record,f,ensure_ascii=False,indent=2)
    f.write('\n')
PY
printf 'CEMO05 A-17 smoke clone DROPPED database=%s source=%s\n' "$TARGET" "$SOURCE"

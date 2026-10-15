#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET='tajwal_qa_shut0405_202605_snap_smoke_world'
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
python3 - "$RUN_DIR/snapshots/${TARGET}.json" "$TARGET" <<'PY'
import json, sys
with open(sys.argv[1], encoding='utf-8') as stream:
    record = json.load(stream)
if record.get('snapshot') != sys.argv[2] or record.get('source_database') != 'tajwal_qa_shut0405_202605_snap_org' or record.get('stage') != 'disposable-world-action-smoke':
    raise SystemExit('SHUT0405 world-smoke drop refused: exact run-created org-clone record does not match.')
PY
bash "$SCRIPT_DIR/stop-stack.sh" "$TARGET"
connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${TARGET}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "SHUT0405 world-smoke drop refused: $connections connection(s) remain on $TARGET." >&2; exit 1; }
QA_DB_DROP_TARGET="$TARGET" QA_DB_DROP_REASON='world-action-smoke-complete' PGDATABASE=postgres bash "$SCRIPT_DIR/guard-db.sh" --drop
PGDATABASE=postgres dropdb "$TARGET"
remaining="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
[[ "$remaining" == 0 ]] || { echo 'SHUT0405 world-smoke drop failed: exact disposable database still exists.' >&2; exit 1; }
python3 - "$RUN_DIR/snapshots/${TARGET}.json" <<'PY'
import json, sys
from datetime import datetime, timezone
with open(sys.argv[1], encoding='utf-8') as stream:
    record = json.load(stream)
record['status'] = 'dropped'
record['dropped_at_utc'] = datetime.now(timezone.utc).isoformat()
with open(sys.argv[1], 'w', encoding='utf-8') as stream:
    json.dump(record, stream, indent=2)
    stream.write('\n')
PY
printf 'SHUT0405 world-action smoke clone dropped database=%s\n' "$TARGET"

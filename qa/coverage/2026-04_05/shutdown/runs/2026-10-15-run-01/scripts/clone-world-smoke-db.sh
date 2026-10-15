#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET='tajwal_qa_shut0405_202605_snap_smoke_world'
SOURCE='tajwal_qa_shut0405_202605_snap_org'
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
RECORD="$RUN_DIR/snapshots/${TARGET}.json"
REUSE_DROPPED_RECORD=0
if [[ -f "$RECORD" ]]; then
  python3 - "$RECORD" "$TARGET" <<'PY'
import json, sys
with open(sys.argv[1], encoding='utf-8') as stream:
    record = json.load(stream)
if record.get('snapshot') != sys.argv[2] or record.get('source_database') != 'tajwal_qa_shut0405_202605_snap_org' or record.get('stage') != 'disposable-world-action-smoke' or record.get('status') != 'dropped':
    raise SystemExit('SHUT0405 world-smoke clone refused: existing exact-name record is not a dropped clone of the retained org snapshot.')
PY
  REUSE_DROPPED_RECORD=1
fi
QA_DB_CREATE_TARGET="$TARGET" QA_DB_CREATE_TEMPLATE="$SOURCE" PGDATABASE=postgres bash "$SCRIPT_DIR/guard-db.sh" --clone-from "$SOURCE"
target_exists="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
source_exists="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SOURCE}'" | tr -d '\r\n')"
[[ "$target_exists" == 0 && "$source_exists" == 1 ]] || { echo 'SHUT0405 P-9 action smoke clone refused: target must be absent and retained org source present.' >&2; exit 1; }
PGDATABASE=postgres createdb --template="$SOURCE" "$TARGET"
bash "$SCRIPT_DIR/guard-db.sh"
current="$(psql -d "$TARGET" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_database()')"
[[ "$current" == "$TARGET" ]] || { echo "SHUT0405 P-9 action smoke clone opened $current instead of $TARGET." >&2; exit 1; }
python3 - "$RECORD" "$TARGET" "$SOURCE" "$REUSE_DROPPED_RECORD" <<'PY'
import json, sys
path, snapshot, source, reuse = sys.argv[1:]
record = {'snapshot': snapshot, 'source_database': source, 'stage': 'disposable-world-action-smoke', 'created_by': 'clone-world-smoke-db.sh', 'status': 'active'}
with open(path, 'w' if reuse == '1' else 'x', encoding='utf-8') as stream:
    json.dump(record, stream, indent=2)
    stream.write('\n')
PY
printf 'SHUT0405 created disposable world-action smoke clone %s from %s.\n' "$TARGET" "$SOURCE"

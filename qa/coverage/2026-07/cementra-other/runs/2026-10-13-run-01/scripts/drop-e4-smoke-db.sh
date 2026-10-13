#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
TARGET='tajwal_qa_cemo_202607_snap_smoke_e4_manual'
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
[[ -s "$RUN_DIR/snapshots/${TARGET}.json" ]] || { echo 'E-4 smoke drop refused: no run-created clone record exists.' >&2; exit 1; }
python3 - "$RUN_DIR/snapshots/${TARGET}.json" "$TARGET" <<'PY'
import json, sys
with open(sys.argv[1],encoding='utf-8') as stream: record=json.load(stream)
if record.get('snapshot') != sys.argv[2] or record.get('source_database') != 'tajwal_qa_cemo_202607' or record.get('stage') != 'disposable-e4-action-smoke':
    raise SystemExit('E-4 smoke drop refused: the recorded clone does not match the exact working-DB smoke clone.')
PY
"$SCRIPT_DIR/stop-stack.sh" "$TARGET"
connections="$(psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${TARGET}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "E-4 smoke drop refused: $connections database connection(s) remain." >&2; exit 1; }
QA_DB_DROP_TARGET="$TARGET" QA_DB_DROP_REASON='e4-action-smoke-complete' PGDATABASE=postgres "$SCRIPT_DIR/guard-db.sh" --drop
PGDATABASE=postgres dropdb "$TARGET"
remaining="$(psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
[[ "$remaining" == 0 ]] || { echo 'E-4 smoke drop failed: exact disposable database still exists.' >&2; exit 1; }
printf 'CEMO E-4 ACTION-SMOKE CLONE DROPPED database=%s\n' "$TARGET"

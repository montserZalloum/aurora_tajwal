#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
TARGET='tajwal_qa_shut0405_202605'
SNAPSHOT='tajwal_qa_shut0405_202605_snap_org'
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"

python3 - "$RUN_DIR/snapshots/${SNAPSHOT}.json" "$TARGET" "$SNAPSHOT" <<'PY'
import json, sys
path, target, snapshot = sys.argv[1:]
with open(path, encoding='utf-8') as stream:
    record = json.load(stream)
if record.get('snapshot') != snapshot or record.get('source_database') != target or record.get('stage') != 'org':
    raise SystemExit('SHUT0405 restore refused: retained snapshot record is not the target org snapshot.')
PY

bash "$SCRIPT_DIR/guard-db.sh"
bash "$SCRIPT_DIR/stop-stack.sh" "$TARGET"
target_exists="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
snapshot_exists="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SNAPSHOT}'" | tr -d '\r\n')"
[[ "$target_exists" == 1 && "$snapshot_exists" == 1 ]] || { echo 'SHUT0405 restore refused: working DB or retained org snapshot is missing.' >&2; exit 1; }
for database in "$TARGET" "$SNAPSHOT"; do
  connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${database}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
  [[ "$connections" == 0 ]] || { echo "SHUT0405 restore refused: $connections connection(s) remain on $database." >&2; exit 1; }
done

QA_DB_CREATE_TARGET="$TARGET" QA_DB_CREATE_TEMPLATE="$SNAPSHOT" PGDATABASE=postgres bash "$SCRIPT_DIR/guard-db.sh" --clone-from "$SNAPSHOT"
PGDATABASE=postgres dropdb "$TARGET"
PGDATABASE=postgres createdb --template="$SNAPSHOT" "$TARGET"
bash "$SCRIPT_DIR/guard-db.sh"
readback="$(psql -d "$TARGET" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT current_database()||'|'||(SELECT count(*) FROM client WHERE name_ar='شركة العطارات للتشغيل والصيانة (OMCO)')||'|'||(SELECT count(*) FROM site WHERE name_ar='العطارات — شت داون 2026')||'|'||(SELECT count(*) FROM department WHERE name_ar='Shutdown' AND closed_on IS NULL)||'|'||(SELECT count(*) FROM person)||'|'||(SELECT count(*) FROM employment_contract)||'|'||(SELECT count(*) FROM pay_cycle_participation)")"
[[ "$readback" == "${TARGET}|1|1|1|0|0|0" ]] || { echo "SHUT0405 restore failed: org snapshot readback differs: $readback" >&2; exit 1; }
printf 'SHUT0405 working database restored from org snapshot: %s <- %s; readback=%s\n' "$TARGET" "$SNAPSHOT" "$readback"

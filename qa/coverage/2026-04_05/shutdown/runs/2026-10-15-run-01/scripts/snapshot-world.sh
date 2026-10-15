#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
TARGET='tajwal_qa_shut0405_202605_snap_world'
SOURCE='tajwal_qa_shut0405_202605'
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"

[[ ! -e "$RUN_DIR/snapshots/${TARGET}.json" ]] || { echo 'SHUT0405 snapshot refused: world snapshot record already exists; refusing overwrite.' >&2; exit 1; }
bash "$SCRIPT_DIR/stop-stack.sh" "$SOURCE"
QA_DB_CREATE_TARGET="$TARGET" QA_DB_CREATE_TEMPLATE="$SOURCE" PGDATABASE=postgres bash "$SCRIPT_DIR/guard-db.sh" --clone-from "$SOURCE"
target_exists="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
source_exists="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SOURCE}'" | tr -d '\r\n')"
[[ "$target_exists" == 0 && "$source_exists" == 1 ]] || { echo 'SHUT0405 snapshot refused: world target must be absent and working DB present.' >&2; exit 1; }
connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${SOURCE}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "SHUT0405 snapshot refused: $connections connection(s) remain on working DB." >&2; exit 1; }
PGDATABASE=postgres createdb --template="$SOURCE" "$TARGET"
bash "$SCRIPT_DIR/guard-db.sh"
readback="$(psql -d "$TARGET" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT current_database()||'|'||(SELECT count(*) FROM person)||'|'||(SELECT count(*) FROM employment_contract)||'|'||(SELECT count(DISTINCT person_id) FROM employment_contract)||'|'||(SELECT count(*) FROM pay_cycle_participation)||'|'||(SELECT count(*) FROM pattern_assignment)||'|'||(SELECT count(*) FROM person_identifier WHERE kind='client_badge')||'|'||(SELECT count(*) FROM advance)")"
[[ "$readback" == "${TARGET}|41|47|41|41|57|41|30" ]] || { echo "SHUT0405 world snapshot readback differs: $readback" >&2; exit 1; }
sha="$(PGDATABASE=postgres pg_dump --schema-only --no-owner --no-privileges "$TARGET" | shasum -a 256 | awk '{print $1}')"
python3 - "$RUN_DIR/snapshots/${TARGET}.json" "$TARGET" "$SOURCE" "$sha" "$readback" <<'PY'
import json, sys
path, snapshot, source, schema_sha, readback = sys.argv[1:]
parts = readback.split('|')
record = {
    'snapshot': snapshot,
    'source_database': source,
    'stage': 'world',
    'created_at_utc': __import__('datetime').datetime.now(__import__('datetime').timezone.utc).isoformat(),
    'schema_sha256': schema_sha,
    'readback': {
        'database': parts[0], 'people': int(parts[1]), 'contract_versions': int(parts[2]),
        'contracts': int(parts[3]), 'cycle_participants': int(parts[4]), 'assignments': int(parts[5]),
        'client_badges': int(parts[6]), 'advances': int(parts[7]),
    },
    'method': 'createdb --template from the verified working DB after stopping the owned stack and confirming no source connections',
}
with open(path, 'x', encoding='utf-8') as stream:
    json.dump(record, stream, ensure_ascii=False, indent=2)
    stream.write('\n')
PY
printf 'SHUT0405 world snapshot created %s from %s; %s; schema_sha256=%s; stack stopped.\n' "$TARGET" "$SOURCE" "$readback" "$sha"

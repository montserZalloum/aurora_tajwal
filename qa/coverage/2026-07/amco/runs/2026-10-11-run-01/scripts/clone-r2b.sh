#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
AMCO_SOURCE_DB='tajwal_qa_amco_202607_r2_snap_computed'
AMCO_TARGET_DB='tajwal_qa_amco_202607_r2b'
. "$SCRIPT_DIR/qa-env.sh" "$AMCO_TARGET_DB"

[[ -z "$(lsof -nP -t -iTCP:"$AMCO_API_PORT" -sTCP:LISTEN 2>/dev/null || true)" ]] || { echo 'AMCO r2b clone refused: API port 3560 is occupied.' >&2; exit 1; }
[[ -z "$(lsof -nP -t -iTCP:"$AMCO_APP_PORT" -sTCP:LISTEN 2>/dev/null || true)" ]] || { echo 'AMCO r2b clone refused: app port 4733 is occupied.' >&2; exit 1; }

connections="$(PGDATABASE=postgres psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${AMCO_SOURCE_DB}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "AMCO r2b clone refused: $connections connection(s) remain on the source snapshot." >&2; exit 1; }
exists="$(PGDATABASE=postgres psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${AMCO_TARGET_DB}'" | tr -d '\r\n')"
[[ "$exists" == 0 ]] || { echo "AMCO r2b clone refused: $AMCO_TARGET_DB already exists." >&2; exit 1; }

QA_DB_CREATE_TARGET="$AMCO_TARGET_DB" QA_DB_CREATE_TEMPLATE="$AMCO_SOURCE_DB" PGDATABASE=postgres "$SCRIPT_DIR/guard-db.sh" --clone-from "$AMCO_SOURCE_DB"
PGDATABASE=postgres createdb --template="$AMCO_SOURCE_DB" "$AMCO_TARGET_DB"
"$SCRIPT_DIR/guard-db.sh"
printf 'Cloned guarded AMCO database: target=%s source=%s source_connections=%s\n' "$AMCO_TARGET_DB" "$AMCO_SOURCE_DB" "$connections"

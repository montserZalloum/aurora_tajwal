#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
[[ $# == 2 ]] || { echo 'usage: snapshot-db.sh <tajwal_qa_gfva_source> <tajwal_qa_gfva_snapshot>' >&2; exit 2; }
SOURCE_DB="$1"
TARGET_DB="$2"
. "$SCRIPT_DIR/qa-env.sh" "$SOURCE_DB"
bash "$SCRIPT_DIR/guard-db.sh"
[[ "$TARGET_DB" == tajwal_qa_gfva_* && "$TARGET_DB" != "$SOURCE_DB" ]] || { echo 'GF verify A snapshot refused: target must be a distinct lane-prefixed database.' >&2; exit 1; }

for lane_port in "$GFVA_API_PORT" "$GFVA_APP_PORT"; do
  if [[ -n "$(lsof -nP -t -iTCP:"$lane_port" -sTCP:LISTEN 2>/dev/null || true)" ]]; then
    echo "GF verify A snapshot refused: lane port $lane_port is still listening." >&2
    exit 1
  fi
done
existing="$(PGDATABASE=postgres psql "postgres://tajwal:tajwal@localhost:5433/postgres" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET_DB}'" | tr -d '\r\n')"
[[ "$existing" == 0 ]] || { echo "GF verify A snapshot refused: $TARGET_DB already exists." >&2; exit 1; }
active="$(PGDATABASE=postgres psql "$GFVA_DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${SOURCE_DB}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
[[ "$active" == 0 ]] || { echo "GF verify A snapshot refused: $SOURCE_DB has active connections." >&2; exit 1; }
PGDATABASE=postgres createdb --template="$SOURCE_DB" "$TARGET_DB"
printf 'SNAPSHOT PASS source=%s target=%s\n' "$SOURCE_DB" "$TARGET_DB"

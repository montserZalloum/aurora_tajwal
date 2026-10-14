#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-}"
SOURCE="${2:-}"
[[ "$TARGET" == tajwal_qa_gx_a && "$SOURCE" == tajwal_qa_gx_a_snap_imported ]] || { echo 'Reset guard FAILED: only main from its own imported snapshot is allowed.' >&2; exit 1; }
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
MAINTENANCE_URL="$(python3 - "$DATABASE_URL" <<'PY'
import sys
from urllib.parse import urlsplit, urlunsplit
p = urlsplit(sys.argv[1])
print(urlunsplit((p.scheme, p.netloc, '/postgres', p.query, p.fragment)))
PY
)"
present="$(rtk proxy psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname IN ('$TARGET','$SOURCE')")"
[[ "$present" == 2 ]] || { echo 'Reset guard FAILED: owned target and imported source must both exist.' >&2; exit 1; }
active="$(rtk proxy psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname IN ('$TARGET','$SOURCE') AND pid<>pg_backend_pid()")"
[[ "$active" == 0 ]] || { echo "Reset guard FAILED: source/target has active sessions ($active); no sessions were terminated." >&2; exit 1; }
rtk proxy psql "$MAINTENANCE_URL" -X -v ON_ERROR_STOP=1 -c "DROP DATABASE $TARGET" >/dev/null
rtk proxy psql "$MAINTENANCE_URL" -X -v ON_ERROR_STOP=1 -c "CREATE DATABASE $TARGET TEMPLATE $SOURCE" >/dev/null
"$SCRIPT_DIR/guard-db.sh"
printf 'Reset %s from unchanged %s.\n' "$TARGET" "$SOURCE"

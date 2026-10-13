#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-}"; SOURCE="${2:-}"
case "$TARGET" in tajwal_qa_gx_b2|tajwal_qa_gx_b2_noholder|tajwal_qa_gx_b2_snap_start|tajwal_qa_gx_b2_snap_controls|tajwal_qa_gx_b2_snap_final|tajwal_qa_gx_b2_noholder_snap_final) ;; *) echo 'Clone guard FAILED: target outside qb2 allowlist' >&2; exit 1;; esac
case "$SOURCE" in tajwal_qa_gx_a_snap_sheets|tajwal_qa_gx_b2|tajwal_qa_gx_b2_snap_start|tajwal_qa_gx_b2_noholder) ;; *) echo 'Clone guard FAILED: source outside approved qb2 snapshot/lane allowlist' >&2; exit 1;; esac
[[ "$TARGET" != "$SOURCE" ]] || { echo 'Clone guard FAILED: source equals target' >&2; exit 1; }
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
MAINTENANCE_URL="$(python3 - "$DATABASE_URL" <<'PY'
import sys
from urllib.parse import urlsplit,urlunsplit
p=urlsplit(sys.argv[1]); print(urlunsplit((p.scheme,p.netloc,'/postgres',p.query,p.fragment)))
PY
)"
count="$(rtk proxy psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname IN ('$TARGET','$SOURCE')")"
[[ "$count" == 1 ]] || { echo 'Clone guard FAILED: target exists or source is missing' >&2; exit 1; }
active="$(rtk proxy psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='$SOURCE' AND pid<>pg_backend_pid()")"
[[ "$active" == 0 ]] || { echo "Clone guard FAILED: source has active connections ($active)" >&2; exit 1; }
rtk proxy psql "$MAINTENANCE_URL" -X -v ON_ERROR_STOP=1 -c "CREATE DATABASE $TARGET TEMPLATE $SOURCE" >/dev/null
printf 'Created %s from %s.\n' "$TARGET" "$SOURCE"

#!/usr/bin/env bash
# Clone only the named read-only QA snapshots into this code lane's allowlisted databases.
set -euo pipefail
WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r02-prep"
source_db="${1:-}"
target_db="${2:-}"
case "$source_db" in
  tajwal_qa_e20jul_after_payroll|tajwal_qa_e20jul_after_sheets|tajwal_qa_oc_s2_after_step4c|tajwal_qa_phosphate_snap_payroll_rerun_final) ;;
  *) echo 'Clone refused: source snapshot is not allowlisted' >&2; exit 1 ;;
esac
case "$target_db" in
  tajwal_qa_r02c_e20pay|tajwal_qa_r02c_ocstep4c|tajwal_qa_r02c_phosrun|tajwal_qa_r02c_p7smoke) ;;
  *) echo 'Clone refused: target clone is not allowlisted' >&2; exit 1 ;;
esac
[[ -f "$WORKTREE/.env" ]] || { echo 'Clone refused: worktree .env is missing' >&2; exit 1; }
set -a
. "$WORKTREE/.env"
set +a
MAINTENANCE_URL="$(python3 - <<'PYURL'
import os
from urllib.parse import urlsplit, urlunsplit
p = urlsplit(os.environ['DATABASE_URL'])
print(urlunsplit((p.scheme, p.netloc, '/postgres', p.query, p.fragment)))
PYURL
)"
source_state="$(psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT (SELECT count(*)::int FROM pg_database WHERE datname = '$source_db') || ':' || (SELECT count(*)::int FROM pg_stat_activity WHERE datname = '$source_db')")"
[[ "$source_state" != 0:* ]] || { echo "Clone refused: source snapshot $source_db does not exist" >&2; exit 1; }
source_connections="${source_state#*:}"
[[ "$source_connections" == 0 ]] || { echo "Clone refused: source snapshot has $source_connections active connection(s)" >&2; exit 1; }
target_exists="$(psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_database WHERE datname = '$target_db') THEN 't' ELSE 'f' END")"
[[ "$target_exists" == f ]] || { echo "Clone refused: target $target_db already exists" >&2; exit 1; }
psql "$MAINTENANCE_URL" -X -q -v ON_ERROR_STOP=1 -c "CREATE DATABASE $target_db TEMPLATE $source_db"
printf 'Clone created: %s from %s (source connections=%s)\n' "$target_db" "$source_db" "$source_connections"

#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
clone="${1:-}"
case "$clone" in
  tajwal_qa_r02c_e20pay|tajwal_qa_r02c_ocstep4c|tajwal_qa_r02c_phosrun|tajwal_qa_r02c_p7smoke) ;;
  *) echo 'Drop refused: clone name is not allowlisted' >&2; exit 1 ;;
esac

source "$SCRIPT_DIR/code-qa-env.sh" "$clone"
"$SCRIPT_DIR/code-guard-db.sh" db
admin_url="$(python3 -c 'import os; from urllib.parse import urlsplit, urlunsplit; p=urlsplit(os.environ["DATABASE_URL"]); print(urlunsplit((p.scheme,p.netloc,"/postgres",p.query,p.fragment)))')"
other_connections="$(psql "$admin_url" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='$clone' AND pid <> pg_backend_pid()")"
[[ "$other_connections" == 0 ]] || { echo "Drop refused: $clone has $other_connections other active connection(s)" >&2; exit 1; }
psql "$admin_url" -X -q -v ON_ERROR_STOP=1 -c "DROP DATABASE $clone"
printf 'QA clone dropped: %s\n' "$clone"

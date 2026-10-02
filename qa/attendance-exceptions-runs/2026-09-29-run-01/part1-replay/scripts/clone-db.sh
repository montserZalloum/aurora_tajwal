#!/usr/bin/env bash
set -euo pipefail
EXPECTED=tajwal_qa_e2elib_replay
SOURCE=tajwal_qa_amend_rt01_snap_start
[[ "${QA_EXPECTED_DB:-$EXPECTED}" == "$EXPECTED" ]] || { echo 'Clone guard FAILED: unexpected target' >&2; exit 1; }
set -a
. "/Users/montaser/projects/corex-customers/tajwal/.env"
set +a
[[ -n "${DATABASE_URL:-}" ]] || { echo 'Clone guard FAILED: repository DATABASE_URL missing' >&2; exit 1; }
# This narrowly scoped admin connection is used only for the brief-authorized clone operation.
admin_url="$(python3 -c 'import os; from urllib.parse import urlsplit,urlunsplit; p=urlsplit(os.environ["DATABASE_URL"]); print(urlunsplit((p.scheme,p.netloc,"/postgres",p.query,p.fragment)))')"
active="$(psql "$admin_url" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='$SOURCE'")"
[[ "$active" == 0 ]] || { echo "Clone guard FAILED: template has $active connection(s)" >&2; exit 1; }
exists="$(psql "$admin_url" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='$EXPECTED'")"
[[ "$exists" == 0 ]] || { echo 'Clone guard FAILED: target already exists; refusing to replace it' >&2; exit 1; }
psql "$admin_url" -X -q -v ON_ERROR_STOP=1 -c "CREATE DATABASE $EXPECTED TEMPLATE $SOURCE"
export QA_EXPECTED_DB="$EXPECTED" DATABASE_URL PGDATABASE="$EXPECTED" POSTGRES_DB="$EXPECTED" QA_API_PORT=3820 QA_APP_PORT=4993
eval "$(python3 -c 'import os,shlex; from urllib.parse import urlsplit,urlunsplit; expected="tajwal_qa_e2elib_replay"; [(lambda p,n: print("export "+n+"="+shlex.quote(urlunsplit((p.scheme,p.netloc,"/"+expected,p.query,p.fragment)))))(urlsplit(v),n) for n,v in os.environ.items() if v.startswith(("postgres://","postgresql://"))]')"
"/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/part1-replay/scripts/guard-db.sh" verify
printf 'clone_target=%s\nclone_template=%s\ntemplate_connections_before_clone=%s\n' "$EXPECTED" "$SOURCE" "$active"

#!/usr/bin/env bash
set -euo pipefail
WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r02-prep"
set -a
. "$WORKTREE/.env"
set +a
export TEST_DATABASE_URL="$(python3 - "$DATABASE_URL" <<'PYURL'
import sys
from urllib.parse import urlsplit, urlunsplit
p = urlsplit(sys.argv[1])
print(urlunsplit((p.scheme, p.netloc, '/tajwal_test_r02code', p.query, p.fragment)))
PYURL
)"
psql "$TEST_DATABASE_URL" -X -q -A -t -F '|' -c "select datname,coalesce(state,'none'),coalesce(wait_event_type,''),coalesce(wait_event,''),count(*) from pg_stat_activity where datname like 'tajwal_test_r02code%' group by datname,state,wait_event_type,wait_event order by datname"

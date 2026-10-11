#!/usr/bin/env bash
# Run-02 code-lane isolated QA environment. Never points a command at a source snapshot.
set -euo pipefail

RUN_DIR="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r02-prep/qa/coverage/2026-07/phosphate/runs/2026-10-10-run-02-prep"
WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r02-prep"
EXPECTED_DB="${1:-}"
case "$EXPECTED_DB" in
  tajwal_qa_r02c_e20pay|tajwal_qa_r02c_ocstep4c|tajwal_qa_r02c_phosrun|tajwal_qa_r02c_p7smoke) ;;
  *) echo 'QA environment error: clone name is not allowlisted' >&2; return 1 2>/dev/null || exit 1 ;;
esac
export EXPECTED_DB
[[ -f "$WORKTREE/.env" ]] || { echo 'QA environment error: worktree .env is missing' >&2; return 1 2>/dev/null || exit 1; }

set -a
. "$WORKTREE/.env"
set +a
eval "$(python3 - "$EXPECTED_DB" <<'PYURL'
import os, shlex, sys
from urllib.parse import urlsplit, urlunsplit
expected = sys.argv[1]
for name, value in os.environ.items():
    if value.startswith(('postgres://', 'postgresql://')):
        p = urlsplit(value)
        print('export ' + name + '=' + shlex.quote(urlunsplit((p.scheme, p.netloc, '/' + expected, p.query, p.fragment))))
PYURL
)"

[[ -n "${DATABASE_URL:-}" ]] || { echo 'QA environment error: DATABASE_URL missing' >&2; return 1 2>/dev/null || exit 1; }
unset PGSERVICE PGHOSTADDR PGSERVICEFILE || true
eval "$(python3 - <<'PGENV'
import os, shlex
from urllib.parse import urlsplit, unquote, parse_qs
p = urlsplit(os.environ['DATABASE_URL'])
values = {'PGHOST': p.hostname or '', 'PGPORT': str(p.port or 5432), 'PGUSER': unquote(p.username or ''), 'PGPASSWORD': unquote(p.password or ''), 'PGDATABASE': os.environ['EXPECTED_DB'], 'POSTGRES_DB': os.environ['EXPECTED_DB']}
sslmode = parse_qs(p.query).get('sslmode')
if sslmode: values['PGSSLMODE'] = sslmode[0]
for key, value in values.items(): print('export ' + key + '=' + shlex.quote(value))
PGENV
)"

export RUN_DIR WORKTREE
export QA_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_EXPECTED_DB="$EXPECTED_DB"
export PORT=3560 QA_API_PORT=3560 QA_APP_PORT=4733
export TAJWAL_E2E_API_PORT=3560 TAJWAL_E2E_APP_PORT=4733 TAJWAL_E2E_WORKTREE="$WORKTREE"
export TZ=Asia/Amman TAJWAL_E2E_RUN_DIR="$RUN_DIR"
export QA_API_PID_FILE="$RUN_DIR/scripts/api-3560.pid" QA_APP_PID_FILE="$RUN_DIR/scripts/app-4733.pid"

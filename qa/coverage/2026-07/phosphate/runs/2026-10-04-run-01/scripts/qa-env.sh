#!/usr/bin/env bash
# Load the build's copied .env and force every PostgreSQL URL to this isolated DB.
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01"
WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos"
EXPECTED_DB="tajwal_qa_phosphate"
if [[ ! -f "$WORKTREE/.env" ]]; then
  echo "QA environment error: wt-phos .env is missing" >&2
  return 1 2>/dev/null || exit 1
fi
set -a
. "$WORKTREE/.env"
set +a
eval "$(python3 - <<'PYURL'
import os, shlex
from urllib.parse import urlsplit, urlunsplit
expected = 'tajwal_qa_phosphate'
for name, value in os.environ.items():
    if value.startswith(('postgres://', 'postgresql://')):
        p = urlsplit(value)
        print('export ' + name + '=' + shlex.quote(urlunsplit((p.scheme, p.netloc, '/' + expected, p.query, p.fragment))))
PYURL
)"
if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "QA environment error: DATABASE_URL missing after loading .env" >&2
  return 1 2>/dev/null || exit 1
fi
unset PGSERVICE PGHOSTADDR PGSERVICEFILE || true
eval "$(python3 - <<'PYPG'
import os, shlex
from urllib.parse import urlsplit, unquote, parse_qs
p = urlsplit(os.environ['DATABASE_URL'])
values = {'PGHOST': p.hostname or '', 'PGPORT': str(p.port or 5432),
          'PGUSER': unquote(p.username or ''), 'PGPASSWORD': unquote(p.password or '')}
sslmode = parse_qs(p.query).get('sslmode')
if sslmode: values['PGSSLMODE'] = sslmode[0]
for key, value in values.items(): print('export ' + key + '=' + shlex.quote(value))
PYPG
)"
export RUN_DIR WORKTREE EXPECTED_DB
export QA_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_EXPECTED_DB="$EXPECTED_DB"
export PGDATABASE="$EXPECTED_DB" POSTGRES_DB="$EXPECTED_DB"
export PORT=3500 QA_API_PORT=3500 QA_APP_PORT=4673
export TAJWAL_E2E_API_PORT=3500 TAJWAL_E2E_APP_PORT=4673 TAJWAL_E2E_WORKTREE="$WORKTREE"
export TZ=Asia/Amman
export TAJWAL_E2E_RUN_DIR="$RUN_DIR"
export QA_API_PID_FILE="$RUN_DIR/scripts/api-3500.pid" QA_APP_PID_FILE="$RUN_DIR/scripts/app-4673.pid"

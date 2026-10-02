#!/usr/bin/env bash
# Source only through qa-run.sh. Load the build's copied .env, then rewrite every
# PostgreSQL URL and libpq database selector to the isolated Run 03 database.
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-02-qp8-smoke"
WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s"
HARNESS_DIR="/Users/montaser/projects/corex-customers/tajwal-qa-work/harness"
EXPECTED_DB="tajwal_qa_e2e_qp8s"

if [[ ! -f "$WORKTREE/.env" ]]; then
  echo "QA environment error: worktree .env is missing" >&2
  return 1 2>/dev/null || exit 1
fi
set -a
. "$WORKTREE/.env"
set +a

# Preserve connection details, but force every exported PostgreSQL URL to the
# one permitted database. Credentials and rewritten URLs are never printed.
eval "$(python3 - <<'PYURL'
import os, shlex
from urllib.parse import urlsplit, urlunsplit
expected = 'tajwal_qa_e2e_qp8s'
for name, value in os.environ.items():
    if value.startswith(('postgres://', 'postgresql://')):
        p = urlsplit(value)
        rewritten = urlunsplit((p.scheme, p.netloc, '/' + expected, p.query, p.fragment))
        print('export ' + name + '=' + shlex.quote(rewritten))
PYURL
)"

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "QA environment error: DATABASE_URL missing after loading worktree .env" >&2
  return 1 2>/dev/null || exit 1
fi

# Align libpq environment with the rewritten URL. PGSERVICE is prohibited by
# the guard because it can silently override PGHOST/PGDATABASE.
unset PGSERVICE PGHOSTADDR PGSERVICEFILE || true
eval "$(python3 - <<'PYPG'
import os, shlex
from urllib.parse import urlsplit, unquote, parse_qs
p = urlsplit(os.environ['DATABASE_URL'])
values = {'PGHOST': p.hostname or '', 'PGPORT': str(p.port or 5432),
          'PGUSER': unquote(p.username or ''), 'PGPASSWORD': unquote(p.password or '')}
q = parse_qs(p.query)
if 'sslmode' in q: values['PGSSLMODE'] = q['sslmode'][0]
for key, value in values.items(): print('export ' + key + '=' + shlex.quote(value))
PYPG
)"
export RUN_DIR WORKTREE HARNESS_DIR EXPECTED_DB
export QA_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_EXPECTED_DB="$EXPECTED_DB"
export TAJWAL_E2E_RUN_DIR="$RUN_DIR" TAJWAL_E2E_QA_RUNNER="$RUN_DIR/scripts/qa-run.sh"
export PGDATABASE="$EXPECTED_DB" POSTGRES_DB="$EXPECTED_DB"
export PORT=3810 QA_API_PORT=3810 QA_APP_PORT=4883
export TAJWAL_E2E_API_PORT=3810 TAJWAL_E2E_APP_PORT=4883 TAJWAL_E2E_WORKTREE="$WORKTREE"
export TZ=Asia/Amman

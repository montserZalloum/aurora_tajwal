#!/usr/bin/env bash
# Source this file before every QA database command or QA stack process.
set -a
. "/Users/montaser/projects/corex-customers/tajwal/.env"
set +a

export QA_EXPECTED_DB=tajwal_qa_amend_rt01
export TAJWAL_E2E_EXPECTED_DB="$QA_EXPECTED_DB"
export TAJWAL_E2E_WORKTREE=/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1
export TAJWAL_E2E_RUN_DIR=/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/part1-amend-retest
export TAJWAL_E2E_API_PORT=3600
export TAJWAL_E2E_APP_PORT=4773
if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "AR QA environment error: DATABASE_URL is missing after loading the repo .env" >&2
  return 1 2>/dev/null || exit 1
fi

# Rewrite every exported PostgreSQL URL without exposing credentials in output.
while IFS= read -r qa_assignment; do
  eval "$qa_assignment"
done < <(python3 - <<'PYURL'
import os, shlex
from urllib.parse import urlsplit, urlunsplit
expected = 'tajwal_qa_amend_rt01'
for name, value in os.environ.items():
    if value.startswith(('postgres://', 'postgresql://')):
        parsed = urlsplit(value)
        rewritten = urlunsplit((parsed.scheme, parsed.netloc, '/' + expected, parsed.query, parsed.fragment))
        print('export ' + name + '=' + shlex.quote(rewritten))
PYURL
)

# Provide libpq variables for the one-time createdb command without constructing
# or printing a second connection URL. Normal migrations/runtime use DATABASE_URL.
while IFS= read -r qa_assignment; do
  eval "$qa_assignment"
done < <(python3 - <<'PYPG'
import os, shlex
from urllib.parse import urlsplit, unquote, parse_qs
p = urlsplit(os.environ['DATABASE_URL'])
values = {
    'PGHOST': p.hostname or '',
    'PGPORT': str(p.port or 5432),
    'PGUSER': unquote(p.username or ''),
    'PGPASSWORD': unquote(p.password or ''),
}
qs = parse_qs(p.query)
if 'sslmode' in qs: values['PGSSLMODE'] = qs['sslmode'][0]
for name, value in values.items():
    print('export ' + name + '=' + shlex.quote(value))
PYPG
)

export PGDATABASE="$QA_EXPECTED_DB"
export POSTGRES_DB="$QA_EXPECTED_DB"
export PORT=3600
export QA_API_PORT=3600
export QA_APP_PORT=4773
export TZ=Asia/Amman
unset CLASSIFICATION_REQUEST_AUTO_DRAIN_DISABLED

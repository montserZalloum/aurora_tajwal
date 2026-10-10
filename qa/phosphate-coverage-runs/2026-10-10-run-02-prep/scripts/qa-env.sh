#!/usr/bin/env bash
# Load this worktree's copied .env and point every PostgreSQL URL at one allowlisted QA DB.
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(cd -- "$SCRIPT_DIR/../../../.." && pwd)"
EXPECTED_DB="${1:-}"
case "$EXPECTED_DB" in
  tajwal_qa_phos_run02|tajwal_qa_phos_run02_setup|tajwal_qa_phos_run02_proof|tajwal_qa_phos_run02_proof_setup|tajwal_qa_phos_run02_dry|tajwal_qa_r02m_setup|tajwal_qa_r02m_pay) ;;
  *) echo "QA environment error: database name is not in the Run-02 allowlist" >&2; return 1 2>/dev/null || exit 1 ;;
esac

if [[ ! -f "$WORKTREE/.env" ]]; then
  echo "QA environment error: this worktree's .env is missing" >&2
  return 1 2>/dev/null || exit 1
fi
set -a
. "$WORKTREE/.env"
set +a

eval "$(python3 - "$EXPECTED_DB" <<'PYURL'
import os, shlex, sys
from urllib.parse import urlsplit, urlunsplit
expected = sys.argv[1]
found = False
for name, value in os.environ.items():
    if value.startswith(('postgres://', 'postgresql://')):
        p = urlsplit(value)
        print('export ' + name + '=' + shlex.quote(urlunsplit((p.scheme, p.netloc, '/' + expected, p.query, p.fragment))))
        if name == 'DATABASE_URL': found = True
if not found:
    raise SystemExit('DATABASE_URL is missing after loading this worktree .env')
PYURL
)"

if [[ -z "${SEED_DEFAULT_PASSWORD:-}" ]]; then
  echo "QA environment error: SEED_DEFAULT_PASSWORD is missing" >&2
  return 1 2>/dev/null || exit 1
fi

# Invitation activation has its own credential source. Never fall back to the staff seed password.
INVITED_USER_PASSWORD="${TAJWAL_QA_INVITED_PASSWORD:-${TAJWAL_E2E_INVITED_PASSWORD:-}}"
if [[ -z "$INVITED_USER_PASSWORD" && -n "${TAJWAL_QA_INVITED_PASSWORD_FILE:-}" ]]; then
  [[ -r "$TAJWAL_QA_INVITED_PASSWORD_FILE" ]] || { echo "QA environment error: invited-password file is not readable" >&2; return 1 2>/dev/null || exit 1; }
  IFS= read -r INVITED_USER_PASSWORD < "$TAJWAL_QA_INVITED_PASSWORD_FILE" || true
fi
export INVITED_USER_PASSWORD

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "QA environment error: DATABASE_URL is missing after loading .env" >&2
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
export PORT=3560 QA_API_PORT=3560 QA_APP_PORT=4733
export TAJWAL_E2E_API_PORT=3560 TAJWAL_E2E_APP_PORT=4733 TAJWAL_E2E_WORKTREE="$WORKTREE"
export TZ=Asia/Amman TAJWAL_E2E_RUN_DIR="$RUN_DIR"
export QA_API_PID_FILE="$RUN_DIR/scripts/api-3560.pid" QA_APP_PID_FILE="$RUN_DIR/scripts/app-4733.pid"

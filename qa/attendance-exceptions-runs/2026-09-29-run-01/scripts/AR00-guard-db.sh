#!/usr/bin/env bash
set -euo pipefail

EXPECTED=tajwal_qa_amend_rt01
if [[ "${QA_EXPECTED_DB:-}" != "$EXPECTED" ]]; then
  echo "AR DB guard refused: QA_EXPECTED_DB mismatch" >&2
  exit 1
fi
python3 - <<'PYGUARD'
import os, sys
from urllib.parse import urlsplit
expected = 'tajwal_qa_amend_rt01'
url = os.environ.get('DATABASE_URL', '')
if not url.startswith(('postgres://', 'postgresql://')):
    print('AR DB guard refused: PostgreSQL DATABASE_URL is required', file=sys.stderr)
    sys.exit(1)
for name, value in os.environ.items():
    if value.startswith(('postgres://', 'postgresql://')):
        database = urlsplit(value).path.lstrip('/').split('/', 1)[0].split('?', 1)[0]
        if database != expected:
            print(f'AR DB guard refused: {name} is not pinned to the lane clone', file=sys.stderr)
            sys.exit(1)
if urlsplit(url).path.lstrip('/').split('/', 1)[0] != expected:
    print('AR DB guard refused: DATABASE_URL target mismatch', file=sys.stderr)
    sys.exit(1)
for name in ('PGDATABASE', 'POSTGRES_DB'):
    value = os.environ.get(name)
    if value and value != expected:
        print(f'AR DB guard refused: {name} target mismatch', file=sys.stderr)
        sys.exit(1)
PYGUARD

api_flag=0
app_flag=0
clone_flag=0
for arg in "$@"; do
  case "$arg" in
    --api) api_flag=1 ;;
    --app) app_flag=1 ;;
    --clone) clone_flag=1 ;;
    *) echo "Usage: AR00-guard-db.sh [--clone] [--api] [--app]" >&2; exit 2 ;;
  esac
done

if (( clone_flag )); then
  [[ "${AR_CLONE_SOURCE:-}" == "tajwal_qa_e2e_r02_retest2" ]] || { echo "AR DB guard refused: clone source mismatch" >&2; exit 1; }
  echo "AR DB guard OK: clone target=$EXPECTED template=tajwal_qa_e2e_r02_retest2"
  exit 0
fi

if (( ! api_flag && ! app_flag )); then
  actual="$(psql --no-psqlrc --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 --dbname "$EXPECTED" --command 'SELECT current_database()')"
  [[ "$actual" == "$EXPECTED" ]] || { echo "AR DB guard refused: connected database mismatch" >&2; exit 1; }
fi

port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
RUN_DIR=/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01

if (( api_flag )); then
  [[ -s "$RUN_DIR/data/AR00-current-api.pid" ]] || { echo "AR DB guard refused: API PID is missing" >&2; exit 1; }
  api_pid="$(tr -d '[:space:]' < "$RUN_DIR/data/AR00-current-api.pid")"
  listeners="$(port_pids 3600 || true)"
  [[ "$listeners" == "$api_pid" ]] || { echo "AR DB guard refused: API PID does not own port 3600" >&2; exit 1; }
  db_count="$(psql --no-psqlrc --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 --dbname "$EXPECTED" --command "SELECT count(*) FROM pg_stat_activity WHERE datname = '$EXPECTED' AND application_name = 'qa-api-3600'")"
  if [[ ! "$db_count" =~ ^[1-9][0-9]*$ ]]; then
    if ! python3 - "$api_pid" "$EXPECTED" <<'PYAPI'
import re, subprocess, sys
from urllib.parse import urlsplit
pid, expected = sys.argv[1:]
r = subprocess.run(['ps', 'eww', '-p', pid, '-o', 'command='], capture_output=True, text=True)
text = r.stdout
match = re.search(r'(?:^|\s)DATABASE_URL=(postgres(?:ql)?://[^\s]+)', text)
ok = r.returncode == 0 and match and urlsplit(match.group(1)).path.lstrip('/') == expected
ok = ok and re.search(r'(?:^|\s)PORT=3600(?:\s|$)', text) and re.search(r'(?:^|\s)PGAPPNAME=qa-api-3600(?:\s|$)', text)
sys.exit(0 if ok else 1)
PYAPI
    then
      echo "AR DB guard refused: API environment could not be verified against the lane clone" >&2
      exit 1
    fi
  fi
fi

if (( app_flag )); then
  [[ -s "$RUN_DIR/data/AR00-current-app.pid" ]] || { echo "AR DB guard refused: app PID is missing" >&2; exit 1; }
  app_pid="$(tr -d '[:space:]' < "$RUN_DIR/data/AR00-current-app.pid")"
  listeners="$(port_pids 4773 || true)"
  [[ "$listeners" == "$app_pid" ]] || { echo "AR DB guard refused: app PID does not own port 4773" >&2; exit 1; }
  headers="$(mktemp)"; body="$(mktemp)"
  trap 'rm -f "$headers" "$body"' EXIT
  status="$(curl -sS --max-time 8 -D "$headers" -o "$body" -w '%{http_code}' http://localhost:4773/api/health || true)"
  [[ "$status" =~ ^2[0-9][0-9]$ ]] && rg -qi '^x-qa-upstream-port: 3600\r?$' "$headers" || {
    echo "AR DB guard refused: app health did not proxy to API 3600" >&2
    exit 1
  }
fi

echo "AR DB guard OK: database=$EXPECTED API_PORT=3600 APP_PORT=4773"

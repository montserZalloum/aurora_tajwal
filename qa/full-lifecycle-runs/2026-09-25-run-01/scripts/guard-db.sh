#!/usr/bin/env bash
set -euo pipefail

EXPECTED=tajwal_qa_e2e_r01
if [[ "${QA_EXPECTED_DB:-}" != "$EXPECTED" ]]; then
  echo "DB guard FAILED: QA_EXPECTED_DB must be $EXPECTED" >&2
  exit 1
fi

python3 - <<'PYGUARD'
import os, sys
from urllib.parse import urlsplit
expected = 'tajwal_qa_e2e_r01'
for name, value in os.environ.items():
    if value.startswith(('postgres://', 'postgresql://')):
        db = urlsplit(value).path.lstrip('/').split('/', 1)[0].split('?', 1)[0]
        if db != expected:
            print(f'DB guard FAILED: {name} targets database {db or "<empty>"}; expected {expected}', file=sys.stderr)
            sys.exit(1)
if not any(name == 'DATABASE_URL' and value.startswith(('postgres://', 'postgresql://')) for name, value in os.environ.items()):
    print('DB guard FAILED: DATABASE_URL is missing or is not a PostgreSQL URL', file=sys.stderr)
    sys.exit(1)
PYGUARD

if [[ "${QA_API_PORT:-}" != "3100" || "${QA_APP_PORT:-}" != "4273" ]]; then
  echo "DB guard FAILED: QA ports must be API 3100 and app 4273" >&2
  exit 1
fi

query_db() {
  if command -v psql >/dev/null 2>&1; then
    PGAPPNAME=qa-guard psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 "$@"
    return
  fi
  if ! command -v docker >/dev/null 2>&1; then
    echo "DB guard FAILED: neither psql nor docker is available" >&2
    return 2
  fi
  local container
  container="$(docker ps --format '{{.Names}} {{.Image}}' | awk 'tolower($0) ~ /postgres/ {print $1; exit}')"
  if [[ -z "$container" ]]; then
    echo "DB guard FAILED: no running Postgres container found" >&2
    return 2
  fi
  docker exec -e PGAPPNAME=qa-guard "$container" psql -U postgres -d "$EXPECTED" -X -q -A -t -v ON_ERROR_STOP=1 "$@"
}

# A missing QA database is expected before creation. Any other connection error fails closed.
check_file="$(mktemp)"
error_file="$(mktemp)"
trap 'rm -f "$check_file" "$error_file"' EXIT
if psql_cmd="$(command -v psql 2>/dev/null)" && [[ -n "$psql_cmd" ]]; then
  if "$psql_cmd" "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'select current_database()' >"$check_file" 2>"$error_file"; then
    actual="$(tr -d '\r\n' <"$check_file")"
    if [[ "$actual" != "$EXPECTED" ]]; then
      echo "DB guard FAILED: connected database is ${actual:-<empty>}; expected $EXPECTED" >&2
      exit 1
    fi
  elif ! rg -qi 'database .* does not exist' "$error_file"; then
    echo "DB guard FAILED: cannot verify the QA database connection" >&2
    exit 1
  fi
elif command -v docker >/dev/null 2>&1; then
  container="$(docker ps --format '{{.Names}} {{.Image}}' | awk 'tolower($0) ~ /postgres/ {print $1; exit}')"
  if [[ -z "$container" ]]; then
    echo "DB guard FAILED: neither psql nor a running Postgres container is available" >&2
    exit 1
  fi
  if docker exec "$container" psql -U postgres -d "$EXPECTED" -X -q -A -t -v ON_ERROR_STOP=1 -c 'select current_database()' >"$check_file" 2>"$error_file"; then
    actual="$(tr -d '\r\n' <"$check_file")"
    if [[ "$actual" != "$EXPECTED" ]]; then
      echo "DB guard FAILED: connected database is ${actual:-<empty>}; expected $EXPECTED" >&2
      exit 1
    fi
  elif ! rg -qi 'database .* does not exist' "$error_file"; then
    echo "DB guard FAILED: cannot verify the QA database connection" >&2
    exit 1
  fi
else
  echo "DB guard FAILED: neither psql nor docker is available" >&2
  exit 1
fi

api_flag=0
app_flag=0
for arg in "$@"; do
  case "$arg" in
    --api) api_flag=1 ;;
    --app) app_flag=1 ;;
    *) echo "DB guard FAILED: unknown option $arg" >&2; exit 1 ;;
  esac
done

port_pids() {
  if command -v lsof >/dev/null 2>&1; then
    lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u
  elif command -v fuser >/dev/null 2>&1; then
    fuser -n tcp "$1" 2>/dev/null | tr ' ' '\n' | sort -u
  else
    return 0
  fi
}

if (( api_flag )); then
  pid_file="/Users/montaser/projects/corex-customers/tajwal-qa-work/harness/api-3100.pid"
  if [[ ! -s "$pid_file" ]]; then
    echo "DB guard FAILED: API PID file is missing" >&2
    exit 1
  fi
  api_pid="$(tr -d '[:space:]' <"$pid_file")"
  p3100="$(port_pids "$QA_API_PORT" || true)"
  p3000="$(port_pids 3000 || true)"
  if [[ "$p3100" != "$api_pid" ]] || printf '%s\n' "$p3000" | rg -qx "$api_pid"; then
    echo "DB guard FAILED: API PID/port isolation check failed for ports 3100 and 3000" >&2
    exit 1
  fi
  db_connections="$(query_db -c "select count(*) from pg_stat_activity where datname = '$EXPECTED' and application_name = 'qa-api-3100'")" || {
    echo "DB guard FAILED: cannot inspect QA API database connections" >&2
    exit 1
  }
  if [[ ! "$db_connections" =~ ^[1-9][0-9]*$ ]]; then
    # Some deployments do not open a pool connection until a data route is called.
    # In that case, verify the listening process's actual environment (without
    # printing it) and pair it with the successful current_database() check above.
    if ! python3 - "$api_pid" "$EXPECTED" <<'PYAPI'
import re, subprocess, sys
from urllib.parse import urlsplit
pid, expected = sys.argv[1:]
r = subprocess.run(['ps', 'eww', '-p', pid, '-o', 'command='], capture_output=True, text=True)
blob = r.stdout
m = re.search(r'(?:^|\s)DATABASE_URL=(postgres(?:ql)?://[^\s]+)', blob)
port = re.search(r'(?:^|\s)PORT=3100(?:\s|$)', blob)
app = re.search(r'(?:^|\s)PGAPPNAME=qa-api-3100(?:\s|$)', blob)
if not (r.returncode == 0 and m and port and app and urlsplit(m.group(1)).path.lstrip('/') == expected):
    sys.exit(1)
PYAPI
    then
      echo "DB guard FAILED: no tagged API connection and the API process environment did not prove QA DB selection" >&2
      exit 1
    fi
  fi
fi

if (( app_flag )); then
  pid_file="/Users/montaser/projects/corex-customers/tajwal-qa-work/harness/app-4273.pid"
  if [[ ! -s "$pid_file" ]]; then
    echo "DB guard FAILED: app PID file is missing" >&2
    exit 1
  fi
  app_pid="$(tr -d '[:space:]' <"$pid_file")"
  p4273="$(port_pids "$QA_APP_PORT" || true)"
  if [[ "$p4273" != "$app_pid" ]]; then
    echo "DB guard FAILED: app PID/port isolation check failed for port 4273" >&2
    exit 1
  fi
  headers="$(mktemp)"
  body="$(mktemp)"
  trap 'rm -f "$check_file" "$error_file" "$headers" "$body"' EXIT
  status="$(curl -sS --max-time 8 -D "$headers" -o "$body" -w '%{http_code}' "http://localhost:${QA_APP_PORT}/api/health" || true)"
  if [[ ! "$status" =~ ^2[0-9][0-9]$ ]] || ! rg -qi '^x-qa-upstream-port: 3100\r?$' "$headers"; then
    echo "DB guard FAILED: app /api/health did not return a successful proxied response from port 3100" >&2
    exit 1
  fi
fi

printf 'DB guard OK: database=%s API_PORT=%s APP_PORT=%s\n' "$EXPECTED" "$QA_API_PORT" "$QA_APP_PORT"

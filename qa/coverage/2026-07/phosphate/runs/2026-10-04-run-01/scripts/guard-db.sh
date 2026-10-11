#!/usr/bin/env bash
set -euo pipefail
EXPECTED_DB="${QA_EXPECTED_DB:-}"
[[ "$EXPECTED_DB" == "tajwal_qa_phosphate" ]] || { echo "DB guard FAILED: expected tajwal_qa_phosphate" >&2; exit 1; }
api_flag=0 app_flag=0 create_mode=0
for arg in "$@"; do
  case "$arg" in
    --api) api_flag=1 ;;
    --app) app_flag=1 ;;
    --create-from-template0) create_mode=1 ;;
    *) echo "DB guard FAILED: unknown option $arg" >&2; exit 2 ;;
  esac
done
python3 - "$EXPECTED_DB" "$create_mode" <<'PYGUARD'
import os, sys
from urllib.parse import urlsplit, unquote
expected, create_mode = sys.argv[1], int(sys.argv[2])
if os.environ.get('QA_EXPECTED_DB') != expected or os.environ.get('TAJWAL_E2E_EXPECTED_DB') != expected:
    raise SystemExit('DB guard FAILED: QA_EXPECTED_DB and TAJWAL_E2E_EXPECTED_DB must match the allowlisted DB')
for name, value in os.environ.items():
    if name == 'DATABASE_URL' or name.endswith('_DATABASE_URL'):
        if value.startswith(('postgres://', 'postgresql://')):
            db = unquote(urlsplit(value).path.lstrip('/').split('/', 1)[0])
            if db != expected: raise SystemExit(f'DB guard FAILED: {name} targets a different database')
url = urlsplit(os.environ.get('DATABASE_URL', ''))
if url.scheme not in ('postgres', 'postgresql'):
    raise SystemExit('DB guard FAILED: DATABASE_URL is missing or not PostgreSQL')
for name, want in (('PGHOST', url.hostname or ''), ('PGPORT', str(url.port or 5432)), ('PGUSER', unquote(url.username or ''))):
    if os.environ.get(name) and os.environ[name] != want: raise SystemExit(f'DB guard FAILED: {name} does not match DATABASE_URL')
for name in ('PGDATABASE', 'POSTGRES_DB'):
    want = 'postgres' if create_mode and name == 'PGDATABASE' else expected
    if os.environ.get(name) != want: raise SystemExit(f'DB guard FAILED: {name} does not match the guarded target')
if any(os.environ.get(n) for n in ('PGSERVICE', 'PGHOSTADDR', 'PGSERVICEFILE')):
    raise SystemExit('DB guard FAILED: libpq service/host overrides are prohibited')
if create_mode and (os.environ.get('QA_DB_CREATE_TARGET') != expected or os.environ.get('QA_DB_CREATE_TEMPLATE') != 'template0'):
    raise SystemExit('DB guard FAILED: create mode is limited to this QA target from template0')
PYGUARD
if (( create_mode )); then
  maintenance="$(PGDATABASE=postgres PGAPPNAME=qa-phos-guard psql -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_database()')"
  [[ "$maintenance" == postgres ]] || { echo "DB guard FAILED: maintenance connection is not postgres" >&2; exit 1; }
  exists="$(PGDATABASE=postgres PGAPPNAME=qa-phos-guard psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$EXPECTED_DB')")"
  [[ "$exists" == f ]] || { echo "DB guard FAILED: target exists; refusing to drop or reuse it" >&2; exit 1; }
  printf 'DB guard OK: create target=%s template=template0\n' "$EXPECTED_DB"
  exit 0
fi
actual="$(PGAPPNAME=qa-phos-guard psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'BEGIN READ ONLY; SELECT current_database(); ROLLBACK')"
actual="$(printf '%s' "$actual" | tr -d '\r' | tail -n 1)"
[[ "$actual" == "$EXPECTED_DB" ]] || { echo "DB guard FAILED: connected to a different database" >&2; exit 1; }
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
verify_process_env() {
  local pid="$1" port="$2" kind="$3"
  python3 - "$pid" "$port" "$kind" "$EXPECTED_DB" "${WORKTREE:-}" <<'PYPROC'
import re, subprocess, sys
from urllib.parse import urlsplit, unquote
pid, port, kind, expected, worktree = sys.argv[1:]
r = subprocess.run(['ps', 'eww', '-p', pid, '-o', 'command='], capture_output=True, text=True)
s = r.stdout
m = re.search(r'(?:^|\s)DATABASE_URL=(postgres(?:ql)?://[^\s]+)', s)
db_ok = bool(m and unquote(urlsplit(m.group(1)).path.lstrip('/').split('/', 1)[0]) == expected)
port_name = 'PORT' if kind == 'api' else 'QA_APP_PORT'
port_ok = bool(re.search(r'(?:^|\s)' + port_name + r'=' + re.escape(port) + r'(?:\s|$)', s))
work_ok = ('TAJWAL_E2E_WORKTREE=' + worktree) in s
if r.returncode or not db_ok or not port_ok or not work_ok: raise SystemExit(1)
PYPROC
}
check_process() {
  local kind="$1" port="$2" pid_file="$3"
  [[ -s "$pid_file" ]] || { echo "DB guard FAILED: $kind pid file is missing" >&2; exit 1; }
  local pid; pid="$(tr -d '[:space:]' < "$pid_file")"
  [[ "$(port_pids "$port")" == "$pid" ]] || { echo "DB guard FAILED: $kind pid does not own port $port" >&2; exit 1; }
  verify_process_env "$pid" "$port" "$kind" || { echo "DB guard FAILED: $kind process does not prove its worktree, port and QA database" >&2; exit 1; }
}
if (( api_flag )); then
  check_process api 3500 "${QA_API_PID_FILE:?}"
  status="$(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' http://127.0.0.1:3500/api/health || true)"
  [[ "$status" =~ ^2[0-9][0-9]$ ]] || { echo "DB guard FAILED: API health returned $status" >&2; exit 1; }
fi
if (( app_flag )); then
  check_process app 4673 "${QA_APP_PID_FILE:?}"
  headers="$(mktemp)" body="$(mktemp)"
  status="$(curl -sS --max-time 8 -D "$headers" -o "$body" -w '%{http_code}' http://127.0.0.1:4673/api/health || true)"
  if [[ ! "$status" =~ ^2[0-9][0-9]$ ]] || ! rg -qi '^x-qa-upstream-port: 3500\r?$' "$headers"; then
    rm -f "$headers" "$body"
    echo "DB guard FAILED: app health did not proxy to API port 3500" >&2; exit 1
  fi
  rm -f "$headers" "$body"
fi
printf 'DB guard OK: database=%s API_PORT=3500 APP_PORT=4673\n' "$EXPECTED_DB" >&2

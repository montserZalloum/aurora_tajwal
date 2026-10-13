#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
. "$SCRIPT_DIR/qa-env.sh" tajwal_qa_gx_b1

api_flag=0 app_flag=0
while (($#)); do
  case "$1" in
    --api) api_flag=1 ;;
    --app) app_flag=1 ;;
    *) echo "DB guard refused: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done

python3 - <<'PYGUARD'
import os
from urllib.parse import urlsplit, unquote
expected = 'tajwal_qa_gx_b1'
if os.environ.get('QA_EXPECTED_DB') != expected or os.environ.get('TAJWAL_E2E_EXPECTED_DB') != expected:
    raise SystemExit('DB guard refused: expected database values do not match the lane database')
for name, value in os.environ.items():
    if name == 'DATABASE_URL' or name.endswith('_DATABASE_URL'):
        if value.startswith(('postgres://','postgresql://')):
            db = unquote(urlsplit(value).path.lstrip('/').split('/',1)[0])
            if db != expected: raise SystemExit(f'DB guard refused: {name} targets a different database')
url = urlsplit(os.environ.get('DATABASE_URL',''))
if url.scheme not in ('postgres','postgresql'): raise SystemExit('DB guard refused: DATABASE_URL missing')
if os.environ.get('PGDATABASE') != expected: raise SystemExit('DB guard refused: PGDATABASE mismatch')
if any(os.environ.get(name) for name in ('PGSERVICE','PGHOSTADDR','PGSERVICEFILE')):
    raise SystemExit('DB guard refused: libpq service/host overrides are prohibited')
PYGUARD

actual="$(PGAPPNAME=qa-gx-qb1-guard rtk proxy psql -d "$EXPECTED_DB" -X -q -A -t -v ON_ERROR_STOP=1 -c 'BEGIN READ ONLY; SELECT current_database(); ROLLBACK')"
actual="$(printf '%s' "$actual" | tr -d '\r' | tail -n 1)"
[[ "$actual" == "$EXPECTED_DB" ]] || { echo 'DB guard refused: database connection did not match target.' >&2; exit 1; }

port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
check_process() {
  local kind="$1" listen_port="$2" pid_file="$3"
  [[ -s "$pid_file" ]] || { echo "DB guard refused: $kind PID file missing." >&2; exit 1; }
  local pid
  pid="$(tr -d '[:space:]' < "$pid_file")"
  [[ "$(port_pids "$listen_port")" == "$pid" ]] || { echo "DB guard refused: $kind PID does not own port $listen_port." >&2; exit 1; }
  python3 - "$pid" "$listen_port" "$kind" "$EXPECTED_DB" "$WORKTREE" <<'PYPROC'
import re, subprocess, sys
from urllib.parse import urlsplit, unquote
pid, port, kind, expected, worktree = sys.argv[1:]
r = subprocess.run(['ps','eww','-p',pid,'-o','command='],capture_output=True,text=True)
s = r.stdout
m = re.search(r'(?:^|\s)DATABASE_URL=(postgres(?:ql)?://[^\s]+)',s)
db_ok = bool(m and unquote(urlsplit(m.group(1)).path.lstrip('/').split('/',1)[0]) == expected)
port_name = 'PORT' if kind == 'api' else 'QA_APP_PORT'
port_ok = bool(re.search(r'(?:^|\s)'+port_name+r'='+re.escape(port)+r'(?:\s|$)',s))
work_ok = ('TAJWAL_E2E_WORKTREE='+worktree) in s
if r.returncode or not db_ok or not port_ok or not work_ok: raise SystemExit(1)
PYPROC
}
if (( api_flag )); then
  check_process api 3621 "$QA_API_PID_FILE"
  status="$(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' http://127.0.0.1:3621/api/health || true)"
  [[ "$status" =~ ^2[0-9][0-9]$ ]] || { echo "DB guard refused: API health returned $status." >&2; exit 1; }
fi
if (( app_flag )); then
  check_process app 4621 "$QA_APP_PID_FILE"
  headers="$(mktemp)" body="$(mktemp)"
  status="$(curl -sS --max-time 8 -D "$headers" -o "$body" -w '%{http_code}' http://127.0.0.1:4621/api/health || true)"
  if [[ ! "$status" =~ ^2[0-9][0-9]$ ]] || ! rg -qi '^x-qa-upstream-port: 3621\r?$' "$headers"; then
    rm -f "$headers" "$body"
    echo 'DB guard refused: app health did not proxy to API port 3621.' >&2
    exit 1
  fi
  rm -f "$headers" "$body"
fi
echo "DB guard OK: database=$EXPECTED_DB API_PORT=3621 APP_PORT=4621" >&2

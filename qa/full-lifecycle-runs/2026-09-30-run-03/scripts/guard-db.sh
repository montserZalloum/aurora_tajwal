#!/usr/bin/env bash
set -euo pipefail
BASE_DB="tajwal_qa_e2e_r03"
EXPECTED_DB="${QA_EXPECTED_DB:-$BASE_DB}"
ALLOWED_DBS=("$BASE_DB" "tajwal_qa_e2e_r03rt_closed" "tajwal_qa_e2e_r03rt_open")
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03"
HARNESS_DIR="${HARNESS_DIR:-/Users/montaser/projects/corex-customers/tajwal-qa-work/harness}"
WORKTREE="${TAJWAL_E2E_WORKTREE:-/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03}"
create_mode=0 snapshot_mode=0 retest_create_mode=0 api_flag=0 app_flag=0
for arg in "$@"; do
  case "$arg" in
    --create-from-template0) create_mode=1 ;;
    --create-retest) retest_create_mode=1 ;;
    --create-snapshot) snapshot_mode=1 ;;
    --api) api_flag=1 ;;
    --app) app_flag=1 ;;
    *) echo "DB guard FAILED: unknown option $arg" >&2; exit 2 ;;
  esac
done

allowed_db=0
for allowed in "${ALLOWED_DBS[@]}"; do
  [[ "$EXPECTED_DB" == "$allowed" ]] && allowed_db=1
done
if (( ! allowed_db )); then
  echo "DB guard FAILED: database name is outside the Run 03 allowlist" >&2
  exit 1
fi

# This entire validation runs before any database connection. In particular,
# the negative proof with a tajwal_dev URL must stop here.
python3 - "$EXPECTED_DB" "$create_mode" "$snapshot_mode" "$retest_create_mode" <<'PYGUARD'
import os, sys
from urllib.parse import urlsplit, unquote
expected, create_mode, snapshot_mode, retest_create_mode = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4])
if os.environ.get('QA_EXPECTED_DB') != expected or os.environ.get('TAJWAL_E2E_EXPECTED_DB') != expected:
    print(f'DB guard FAILED: QA_EXPECTED_DB and TAJWAL_E2E_EXPECTED_DB must both be {expected}', file=sys.stderr); sys.exit(1)
if not os.environ.get('DATABASE_URL', '').startswith(('postgres://','postgresql://')):
    print('DB guard FAILED: DATABASE_URL is missing or is not PostgreSQL', file=sys.stderr); sys.exit(1)
for name, value in os.environ.items():
    if (name.endswith('_DATABASE_URL') or name == 'DATABASE_URL') and value.startswith(('postgres://','postgresql://')):
        db = unquote(urlsplit(value).path.lstrip('/').split('/',1)[0].split('?',1)[0])
        if db != expected:
            print(f'DB guard FAILED: {name} targets {db or "<empty>"}; expected {expected}; refused before connecting', file=sys.stderr); sys.exit(1)
url = urlsplit(os.environ['DATABASE_URL'])
url_host = url.hostname or ''
url_port = str(url.port or 5432)
url_user = unquote(url.username or '')
for name, want in (('PGHOST', url_host), ('PGPORT', url_port), ('PGUSER', url_user)):
    got = os.environ.get(name)
    if got and got != want:
        print(f'DB guard FAILED: {name} does not match DATABASE_URL; refused before connecting', file=sys.stderr); sys.exit(1)
for name in ('PGDATABASE','POSTGRES_DB'):
    value = os.environ.get(name)
    allowed_admin_db = (create_mode or snapshot_mode or retest_create_mode) and name == 'PGDATABASE' and value == 'postgres'
    if value and value != expected and not allowed_admin_db:
        print(f'DB guard FAILED: {name} targets {value}; expected {expected}; refused before connecting', file=sys.stderr); sys.exit(1)
if os.environ.get('PGSERVICE') or os.environ.get('PGHOSTADDR') or os.environ.get('PGSERVICEFILE'):
    print('DB guard FAILED: PGSERVICE/PGHOSTADDR/PGSERVICEFILE can override the guarded connection; refused before connecting', file=sys.stderr); sys.exit(1)
if create_mode:
    if os.environ.get('PGDATABASE') != 'postgres' or os.environ.get('QA_DB_CREATE_TARGET') != expected or os.environ.get('QA_DB_CREATE_TEMPLATE') != 'template0':
        print('DB guard FAILED: create mode is limited to target tajwal_qa_e2e_r03 from template0 via maintenance DB postgres', file=sys.stderr); sys.exit(1)
elif snapshot_mode:
    allowed = {f'{expected}_snap_setup', f'{expected}_snap_import', f'{expected}_snap_ac1', f'{expected}_snap_ac1b'}
    if (os.environ.get('PGDATABASE') != 'postgres'
        or os.environ.get('QA_DB_SNAPSHOT_TEMPLATE') != expected
        or os.environ.get('QA_DB_SNAPSHOT_TARGET') not in allowed):
        print('DB guard FAILED: snapshot mode permits only the four named Run 03 snapshots cloned from tajwal_qa_e2e_r03', file=sys.stderr); sys.exit(1)
elif retest_create_mode:
    mappings = {
        'tajwal_qa_e2e_r03rt_closed': 'tajwal_qa_e2e_r03',
        'tajwal_qa_e2e_r03rt_open': 'tajwal_qa_e2e_r03_snap_ac1b',
    }
    if (os.environ.get('PGDATABASE') != 'postgres'
        or os.environ.get('QA_DB_CREATE_TARGET') != expected
        or os.environ.get('QA_DB_CREATE_TEMPLATE') != mappings.get(expected)):
        print('DB guard FAILED: retest creation only permits the two named target/template pairs via maintenance DB postgres', file=sys.stderr); sys.exit(1)
else:
    if os.environ.get('PGDATABASE') != expected:
        print(f'DB guard FAILED: PGDATABASE must be {expected}', file=sys.stderr); sys.exit(1)
PYGUARD

if (( create_mode )); then
  command -v psql >/dev/null 2>&1 || { echo "DB guard FAILED: psql is required" >&2; exit 1; }
  actual="$(PGDATABASE=postgres PGAPPNAME=qa-guard-admin psql -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_database()')" || { echo "DB guard FAILED: maintenance connection unavailable" >&2; exit 1; }
  [[ "$actual" == postgres ]] || { echo "DB guard FAILED: maintenance connection identity mismatch" >&2; exit 1; }
  exists="$(PGDATABASE=postgres PGAPPNAME=qa-guard-admin psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$EXPECTED_DB')")" || { echo "DB guard FAILED: cannot check target database existence" >&2; exit 1; }
  [[ "$exists" == f ]] || { echo "DB guard FAILED: $EXPECTED_DB already exists; refusing to drop or reuse it" >&2; exit 1; }
  printf 'DB guard OK: create target=%s template=template0 maintenance_db=postgres\n' "$EXPECTED_DB"
  exit 0
fi
if (( retest_create_mode )); then
  command -v psql >/dev/null 2>&1 || { echo "DB guard FAILED: psql is required" >&2; exit 1; }
  target="$QA_DB_CREATE_TARGET" template="$QA_DB_CREATE_TEMPLATE"
  actual="$(PGDATABASE=postgres PGAPPNAME=qa-guard-create psql -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_database()')" || { echo "DB guard FAILED: maintenance connection unavailable" >&2; exit 1; }
  [[ "$actual" == postgres ]] || { echo "DB guard FAILED: maintenance connection identity mismatch" >&2; exit 1; }
  exists="$(PGDATABASE=postgres PGAPPNAME=qa-guard-create psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$target')")" || { echo "DB guard FAILED: cannot check target database existence" >&2; exit 1; }
  [[ "$exists" == f ]] || { echo "DB guard FAILED: target $target already exists; refusing to drop or reuse it" >&2; exit 1; }
  exists="$(PGDATABASE=postgres PGAPPNAME=qa-guard-create psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$template')")" || { echo "DB guard FAILED: cannot check template database existence" >&2; exit 1; }
  [[ "$exists" == t ]] || { echo "DB guard FAILED: template $template does not exist" >&2; exit 1; }
  sessions="$(PGDATABASE=postgres PGAPPNAME=qa-guard-create psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname = '$template'")" || { echo "DB guard FAILED: cannot check template connections" >&2; exit 1; }
  [[ "$sessions" == 0 ]] || { echo "DB guard FAILED: template $template has $sessions active connection(s); stop only its permitted test service/client before cloning" >&2; exit 1; }
  printf 'DB guard OK: retest target=%s template=%s active_template_connections=0\n' "$target" "$template"
  exit 0
fi
if (( snapshot_mode )); then
  command -v psql >/dev/null 2>&1 || { echo "DB guard FAILED: psql is required" >&2; exit 1; }
  target="$QA_DB_SNAPSHOT_TARGET"
  exists="$(PGDATABASE=postgres PGAPPNAME=qa-guard-snapshot psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$target')")" || { echo "DB guard FAILED: cannot check snapshot name" >&2; exit 1; }
  [[ "$exists" == f ]] || { echo "DB guard FAILED: snapshot $target already exists; refusing to replace it" >&2; exit 1; }
  sessions="$(PGDATABASE=postgres PGAPPNAME=qa-guard-snapshot psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname = '$EXPECTED_DB'")" || { echo "DB guard FAILED: cannot check template connections" >&2; exit 1; }
  [[ "$sessions" == 0 ]] || { echo "DB guard FAILED: $EXPECTED_DB has $sessions active connection(s); stop the API/clients before taking a TEMPLATE snapshot" >&2; exit 1; }
  printf 'DB guard OK: snapshot=%s template=%s active_template_connections=0\n' "$target" "$EXPECTED_DB"
  exit 0
fi

command -v psql >/dev/null 2>&1 || { echo "DB guard FAILED: psql is required" >&2; exit 1; }
actual="$(PGAPPNAME=qa-guard psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'BEGIN READ ONLY; SELECT current_database(); ROLLBACK')" || { echo "DB guard FAILED: cannot verify guarded database connection" >&2; exit 1; }
actual="$(printf '%s' "$actual" | tr -d '\r' | tail -n 1)"
[[ "$actual" == "$EXPECTED_DB" ]] || { echo "DB guard FAILED: connected to ${actual:-<empty>}; expected $EXPECTED_DB" >&2; exit 1; }

API_PORT="${QA_API_PORT:-3300}"
APP_PORT="${QA_APP_PORT:-4473}"
API_PID_FILE="${QA_API_PID_FILE:-$HARNESS_DIR/api-3300.pid}"
APP_PID_FILE="${QA_APP_PID_FILE:-$HARNESS_DIR/app-4473.pid}"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
verify_process_env() {
  local pid="$1" expected_port="$2" app_name="$3"
  python3 - "$pid" "$expected_port" "$app_name" "$EXPECTED_DB" "$WORKTREE" <<'PYPROC'
import re, subprocess, sys
from urllib.parse import urlsplit, unquote
pid, port, app_name, expected, worktree = sys.argv[1:]
r = subprocess.run(['ps','eww','-p',pid,'-o','command='], capture_output=True, text=True)
s = r.stdout
m = re.search(r'(?:^|\s)DATABASE_URL=(postgres(?:ql)?://[^\s]+)', s)
port_ok = None
db_ok = bool(m and unquote(urlsplit(m.group(1)).path.lstrip('/').split('/',1)[0]) == expected)
if app_name == 'api':
    port_ok = re.search(r'(?:^|\s)PORT=' + re.escape(port) + r'(?:\s|$)',s)
    work_ok = f'TAJWAL_E2E_WORKTREE={worktree}' in s
else:
    port_ok = re.search(r'(?:^|\s)QA_APP_PORT=' + re.escape(port) + r'(?:\s|$)',s)
    work_ok = f'TAJWAL_E2E_WORKTREE={worktree}' in s
if r.returncode or not db_ok or not port_ok or not work_ok: sys.exit(1)
PYPROC
}

if (( api_flag )); then
  pid_file="$API_PID_FILE"
  [[ -s "$pid_file" ]] || { echo "DB guard FAILED: API pid file missing" >&2; exit 1; }
  pid="$(tr -d '[:space:]' < "$pid_file")"
  [[ "$(port_pids "$API_PORT")" == "$pid" ]] || { echo "DB guard FAILED: API PID does not own port $API_PORT" >&2; exit 1; }
  verify_process_env "$pid" "$API_PORT" api || { echo "DB guard FAILED: API process environment does not prove configured worktree/port/QA database" >&2; exit 1; }
  status="$(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$API_PORT/api/health" || true)"
  [[ "$status" =~ ^2[0-9][0-9]$ ]] || { echo "DB guard FAILED: API /api/health returned $status" >&2; exit 1; }
  # The API's pool may close idle PostgreSQL sessions. Its live process DATABASE_URL is
  # verified above; the guarded current_database() readback proves the selected DB endpoint,
  # and health proves the API is serving. Do not require a permanently open pool connection.
fi
if (( app_flag )); then
  pid_file="$APP_PID_FILE"
  [[ -s "$pid_file" ]] || { echo "DB guard FAILED: app pid file missing" >&2; exit 1; }
  pid="$(tr -d '[:space:]' < "$pid_file")"
  [[ "$(port_pids "$APP_PORT")" == "$pid" ]] || { echo "DB guard FAILED: app PID does not own port $APP_PORT" >&2; exit 1; }
  verify_process_env "$pid" "$APP_PORT" app || { echo "DB guard FAILED: app process environment does not prove configured worktree/port/QA environment" >&2; exit 1; }
  headers="$(mktemp)"; body="$(mktemp)"
  status="$(curl -sS --max-time 8 -D "$headers" -o "$body" -w '%{http_code}' "http://127.0.0.1:$APP_PORT/api/health" || true)"
  if [[ ! "$status" =~ ^2[0-9][0-9]$ ]] || ! rg -qi "^x-qa-upstream-port: $API_PORT\r?$" "$headers"; then
    rm -f "$headers" "$body"
    echo "DB guard FAILED: app health did not proxy to API port $API_PORT" >&2; exit 1
  fi
  rm -f "$headers" "$body"
fi
printf 'DB guard OK: database=%s API_PORT=%s APP_PORT=%s\n' "$EXPECTED_DB" "$API_PORT" "$APP_PORT" >&2

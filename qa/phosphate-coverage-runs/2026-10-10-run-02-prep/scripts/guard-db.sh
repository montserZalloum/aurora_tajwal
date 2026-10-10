#!/usr/bin/env bash
set -euo pipefail

ALLOWLIST=(
  tajwal_qa_phos_run02
  tajwal_qa_phos_run02_setup
  tajwal_qa_phos_run02_proof
  tajwal_qa_phos_run02_proof_setup
  tajwal_qa_phos_run02_dry
  tajwal_qa_r02m_setup
  tajwal_qa_r02m_pay
  tajwal_qa_phosphate_snap_payroll_rerun_final
)
allowed() { local item; for item in "${ALLOWLIST[@]}"; do [[ "$item" == "$1" ]] && return 0; done; return 1; }

EXPECTED_DB="${QA_EXPECTED_DB:-}"
allowed "$EXPECTED_DB" || { echo "DB guard FAILED: expected database is outside the Run-02 allowlist" >&2; exit 1; }
[[ "${TAJWAL_E2E_EXPECTED_DB:-}" == "$EXPECTED_DB" ]] || { echo "DB guard FAILED: QA and E2E expected DB values differ" >&2; exit 1; }

api_flag=0 app_flag=0 create_template0=0 clone_source="" drop_db=0
while (($#)); do
  case "$1" in
    --api) api_flag=1 ;;
    --app) app_flag=1 ;;
    --create-from-template0) create_template0=1 ;;
    --clone-from) (($# >= 2)) || { echo "DB guard FAILED: --clone-from needs a database" >&2; exit 2; }; clone_source="$2"; shift ;;
    --drop) drop_db=1 ;;
    *) echo "DB guard FAILED: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done

python3 - "$EXPECTED_DB" "$create_template0" "$clone_source" "$drop_db" <<'PYGUARD'
import os, sys
from urllib.parse import urlsplit, unquote
expected, template0, source, drop = sys.argv[1], int(sys.argv[2]), sys.argv[3], int(sys.argv[4])
allowed = {'tajwal_qa_phos_run02','tajwal_qa_phos_run02_setup','tajwal_qa_phos_run02_proof','tajwal_qa_phos_run02_proof_setup','tajwal_qa_phos_run02_dry','tajwal_qa_r02m_setup','tajwal_qa_r02m_pay','tajwal_qa_phosphate_snap_payroll_rerun_final'}
if os.environ.get('QA_EXPECTED_DB') != expected or os.environ.get('TAJWAL_E2E_EXPECTED_DB') != expected:
    raise SystemExit('DB guard FAILED: QA_EXPECTED_DB and TAJWAL_E2E_EXPECTED_DB must match the allowlisted target')
for name, value in os.environ.items():
    if name == 'DATABASE_URL' or name.endswith('_DATABASE_URL'):
        if value.startswith(('postgres://','postgresql://')):
            db = unquote(urlsplit(value).path.lstrip('/').split('/',1)[0])
            if db != expected: raise SystemExit(f'DB guard FAILED: {name} targets a different database')
url = urlsplit(os.environ.get('DATABASE_URL',''))
if url.scheme not in ('postgres','postgresql'):
    raise SystemExit('DB guard FAILED: DATABASE_URL is missing or not PostgreSQL')
for name, want in (('PGHOST',url.hostname or ''),('PGPORT',str(url.port or 5432)),('PGUSER',unquote(url.username or ''))):
    if os.environ.get(name) and os.environ[name] != want: raise SystemExit(f'DB guard FAILED: {name} does not match DATABASE_URL')
maintenance = bool(template0 or source or drop)
for name in ('PGDATABASE','POSTGRES_DB'):
    want = 'postgres' if maintenance and name == 'PGDATABASE' else expected
    if os.environ.get(name) != want: raise SystemExit(f'DB guard FAILED: {name} does not match the guarded target')
if any(os.environ.get(name) for name in ('PGSERVICE','PGHOSTADDR','PGSERVICEFILE')):
    raise SystemExit('DB guard FAILED: libpq service/host overrides are prohibited')
if template0:
    if expected not in {'tajwal_qa_phos_run02','tajwal_qa_phos_run02_proof'}:
        raise SystemExit('DB guard FAILED: template0 creation is limited to a Run-02 working/proof database')
    if os.environ.get('QA_DB_CREATE_TARGET') != expected or os.environ.get('QA_DB_CREATE_TEMPLATE') != 'template0':
        raise SystemExit('DB guard FAILED: template0 creation target/template do not match')
elif source:
    if source not in allowed or source == expected:
        raise SystemExit('DB guard FAILED: clone source is outside the Run-02 allowlist or equals its target')
    if os.environ.get('QA_DB_CREATE_TARGET') != expected or os.environ.get('QA_DB_CREATE_TEMPLATE') != source:
        raise SystemExit('DB guard FAILED: clone target/source do not match')
elif drop:
    if expected not in {'tajwal_qa_phos_run02','tajwal_qa_phos_run02_proof','tajwal_qa_phos_run02_proof_setup','tajwal_qa_phos_run02_dry','tajwal_qa_r02m_setup','tajwal_qa_r02m_pay'}:
        raise SystemExit('DB guard FAILED: dropping is limited to the working Run-02 database or disposable proof/dry databases')
    if os.environ.get('PGDATABASE') != 'postgres' or os.environ.get('QA_DB_DROP_TARGET') != expected:
        raise SystemExit('DB guard FAILED: drop maintenance database/target do not match')
PYGUARD

db_exists() {
  PGDATABASE=postgres PGAPPNAME=qa-phos-run02-guard rtk proxy psql -X -q -A -t -v ON_ERROR_STOP=1 \
    -c "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$1')"
}
if (( create_template0 )); then
  [[ "$(db_exists "$EXPECTED_DB")" == f ]] || { echo "DB guard FAILED: template0 target already exists; refusing to reuse or drop it" >&2; exit 1; }
  [[ "$(PGDATABASE=postgres PGAPPNAME=qa-phos-run02-guard rtk proxy psql -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_database()')" == postgres ]] || { echo "DB guard FAILED: maintenance connection is not postgres" >&2; exit 1; }
  echo "DB guard OK: create target=$EXPECTED_DB template=template0" >&2
  exit 0
fi
if [[ -n "$clone_source" ]]; then
  [[ "$(db_exists "$EXPECTED_DB")" == f ]] || { echo "DB guard FAILED: clone target already exists; refusing to reuse or drop it" >&2; exit 1; }
  [[ "$(db_exists "$clone_source")" == t ]] || { echo "DB guard FAILED: clone source does not exist" >&2; exit 1; }
  active="$(PGDATABASE=postgres PGAPPNAME=qa-phos-run02-guard rtk proxy psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname = '$clone_source' AND pid <> pg_backend_pid()")"
  [[ "$active" == 0 ]] || { echo "DB guard FAILED: clone source has active connections" >&2; exit 1; }
  echo "DB guard OK: clone target=$EXPECTED_DB source=$clone_source" >&2
  exit 0
fi
if (( drop_db )); then
  [[ "$(db_exists "$EXPECTED_DB")" == t ]] || { echo "DB guard FAILED: drop target does not exist" >&2; exit 1; }
  active="$(PGDATABASE=postgres PGAPPNAME=qa-phos-run02-guard rtk proxy psql -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname = '$EXPECTED_DB' AND pid <> pg_backend_pid()")"
  [[ "$active" == 0 ]] || { echo "DB guard FAILED: drop target has active connections" >&2; exit 1; }
  echo "DB guard OK: drop target=$EXPECTED_DB has no active connections" >&2
  exit 0
fi

actual="$(PGAPPNAME=qa-phos-run02-guard rtk proxy psql -d "$EXPECTED_DB" -X -q -A -t -v ON_ERROR_STOP=1 -c 'BEGIN READ ONLY; SELECT current_database(); ROLLBACK')"
actual="$(printf '%s' "$actual" | tr -d '\r' | tail -n 1)"
[[ "$actual" == "$EXPECTED_DB" ]] || { echo "DB guard FAILED: connected database does not match the target" >&2; exit 1; }

port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
verify_process_env() {
  local pid="$1" port="$2" kind="$3"
  python3 - "$pid" "$port" "$kind" "$EXPECTED_DB" "${WORKTREE:-}" <<'PYPROC'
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
check_process() {
  local kind="$1" port="$2" pid_file="$3"
  [[ -s "$pid_file" ]] || { echo "DB guard FAILED: $kind pid file is missing" >&2; exit 1; }
  local pid; pid="$(tr -d '[:space:]' < "$pid_file")"
  [[ "$(port_pids "$port")" == "$pid" ]] || { echo "DB guard FAILED: $kind pid does not own port $port" >&2; exit 1; }
  verify_process_env "$pid" "$port" "$kind" || { echo "DB guard FAILED: $kind process does not prove its worktree, port and QA database" >&2; exit 1; }
}
if (( api_flag )); then
  check_process api 3560 "${QA_API_PID_FILE:?}"
  status="$(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' http://127.0.0.1:3560/api/health || true)"
  [[ "$status" =~ ^2[0-9][0-9]$ ]] || { echo "DB guard FAILED: API health returned $status" >&2; exit 1; }
fi
if (( app_flag )); then
  check_process app 4733 "${QA_APP_PID_FILE:?}"
  headers="$(mktemp)" body="$(mktemp)"
  status="$(curl -sS --max-time 8 -D "$headers" -o "$body" -w '%{http_code}' http://127.0.0.1:4733/api/health || true)"
  if [[ ! "$status" =~ ^2[0-9][0-9]$ ]] || ! rg -qi '^x-qa-upstream-port: 3560\r?$' "$headers"; then
    rm -f "$headers" "$body"
    echo "DB guard FAILED: app health did not proxy to API port 3560" >&2; exit 1
  fi
  rm -f "$headers" "$body"
fi
echo "DB guard OK: database=$EXPECTED_DB API_PORT=3560 APP_PORT=4733" >&2

#!/usr/bin/env bash
set -euo pipefail

EXPECTED_DB="${QA_EXPECTED_DB:-}"
ALLOWLIST=(tajwal_qa_cemo05_202605 tajwal_qa_cemo05_202605_snap_p0 tajwal_qa_cemo05_202605_snap_smoke_actions tajwal_qa_cemo05_202605_snap_world)
allowed() { local item; for item in "${ALLOWLIST[@]}"; do [[ "$item" == "$1" ]] && return 0; done; return 1; }
allowed "$EXPECTED_DB" || { echo 'CEMO05 stage1 DB guard FAILED: database is outside the exact allowlist.' >&2; exit 1; }
[[ "${TAJWAL_E2E_EXPECTED_DB:-}" == "$EXPECTED_DB" && "${CEMO05_EXPECTED_DB:-}" == "$EXPECTED_DB" ]] || { echo 'CEMO05 stage1 DB guard FAILED: expected DB variables do not match.' >&2; exit 1; }

clone_source=''
clone_flag=0
api_flag=0
app_flag=0
while (($#)); do
  case "$1" in
    --clone-from) (($# >= 2)) || { echo '--clone-from needs a source database.' >&2; exit 2; }; clone_source="$2"; clone_flag=1; shift ;;
    --api) api_flag=1 ;;
    --app) app_flag=1 ;;
    *) echo "CEMO05 stage1 DB guard FAILED: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done

python3 - "$EXPECTED_DB" "$clone_flag" "$clone_source" <<'PY'
import os, sys
from urllib.parse import urlsplit, unquote
expected, clone, source = sys.argv[1], int(sys.argv[2]), sys.argv[3]
allow = {'tajwal_qa_cemo05_202605','tajwal_qa_cemo05_202605_snap_p0','tajwal_qa_cemo05_202605_snap_smoke_actions','tajwal_qa_cemo05_202605_snap_world'}
if os.environ.get('QA_EXPECTED_DB') != expected or os.environ.get('TAJWAL_E2E_EXPECTED_DB') != expected or os.environ.get('CEMO05_EXPECTED_DB') != expected:
    raise SystemExit('CEMO05 stage1 DB guard FAILED: expected DB environment mismatch')
for name, value in os.environ.items():
    if name == 'DATABASE_URL' or name.endswith('_DATABASE_URL'):
        if value.startswith(('postgres://','postgresql://')):
            db = unquote(urlsplit(value).path.lstrip('/').split('/',1)[0])
            if db != expected: raise SystemExit(f'CEMO05 stage1 DB guard FAILED: {name} points to another database')
url = urlsplit(os.environ.get('DATABASE_URL',''))
if url.scheme not in ('postgres','postgresql'):
    raise SystemExit('CEMO05 stage1 DB guard FAILED: DATABASE_URL is missing or not PostgreSQL')
for name, want in (('PGHOST',url.hostname or ''),('PGPORT',str(url.port or 5432)),('PGUSER',unquote(url.username or ''))):
    if os.environ.get(name) and os.environ[name] != want: raise SystemExit(f'CEMO05 stage1 DB guard FAILED: {name} differs from DATABASE_URL')
maintenance_db = 'postgres' if clone else expected
if os.environ.get('PGDATABASE') != maintenance_db or os.environ.get('POSTGRES_DB') != expected:
    raise SystemExit('CEMO05 stage1 DB guard FAILED: PGDATABASE/POSTGRES_DB differs from the guarded target')
if any(os.environ.get(name) for name in ('PGSERVICE','PGHOSTADDR','PGSERVICEFILE')):
    raise SystemExit('CEMO05 stage1 DB guard FAILED: libpq service/host overrides are prohibited')
if clone:
    allowed_clone = expected == 'tajwal_qa_cemo05_202605_snap_world' and source == 'tajwal_qa_cemo05_202605'
    if not allowed_clone or os.environ.get('QA_DB_CREATE_TARGET') != expected or os.environ.get('QA_DB_CREATE_TEMPLATE') != source or source not in allow:
        raise SystemExit('CEMO05 stage1 DB guard FAILED: only the named world snapshot may clone the working DB')
PY

if (( api_flag )); then
  status="$(curl -sS --max-time 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${CEMO05_API_PORT}/api/health" || true)"
  [[ "$status" =~ ^2[0-9][0-9]$ ]] || { echo 'CEMO05 stage1 DB guard FAILED: API health is not 2xx.' >&2; exit 1; }
fi
if (( app_flag )); then
  headers_and_status="$(curl -sS --max-time 3 -D - -o /dev/null -w $'\n%{http_code}' "http://127.0.0.1:${CEMO05_APP_PORT}/api/health" || true)"
  status="${headers_and_status##*$'\n'}"
  upstream="$(printf '%s\n' "$headers_and_status" | awk 'tolower($1)=="x-qa-upstream-port:" {gsub("\r", "", $2); print $2}' | tail -n 1)"
  [[ "$status" =~ ^2[0-9][0-9]$ && "$upstream" == "$CEMO05_API_PORT" ]] || { echo 'CEMO05 stage1 DB guard FAILED: app proxy health/upstream check failed.' >&2; exit 1; }
fi
printf 'CEMO05 stage1 DB guard PASS database=%s api_port=%s app_port=%s\n' "$EXPECTED_DB" "${CEMO05_API_PORT:-3610}" "${CEMO05_APP_PORT:-4783}"

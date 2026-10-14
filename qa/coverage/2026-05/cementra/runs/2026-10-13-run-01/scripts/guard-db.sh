#!/usr/bin/env bash
set -euo pipefail

EXPECTED_DB="${QA_EXPECTED_DB:-}"
ALLOWLIST=(tajwal_qa_cem05_202605 tajwal_qa_cem05_202605_snap_p0 tajwal_qa_cem05_202605_snap_smoke_actions tajwal_qa_cem05_202605_snap_world tajwal_qa_cem05_202605_snap_imported tajwal_qa_cem05_202605_snap_sheets_approved tajwal_qa_cem05_202605_snap_computed tajwal_qa_cem05_202605_snap_sheets_approved_r2 tajwal_qa_cem05_202605_snap_computed_r2 tajwal_qa_cem05_202605_snap_computed_r2_seq2)
allowed() { local item; for item in "${ALLOWLIST[@]}"; do [[ "$item" == "$1" ]] && return 0; done; return 1; }
allowed "$EXPECTED_DB" || { echo 'Cementra May 2026 DB guard FAILED: expected database is outside the allowlist.' >&2; exit 1; }
[[ "${TAJWAL_E2E_EXPECTED_DB:-}" == "$EXPECTED_DB" ]] || { echo 'Cementra May 2026 DB guard FAILED: expected DB values do not match.' >&2; exit 1; }

create_template0=0 clone_source='' drop_db=0 api_flag=0 app_flag=0
while (($#)); do
  case "$1" in
    --create-from-template0) create_template0=1 ;;
    --clone-from) (($# >= 2)) || { echo '--clone-from needs a source database.' >&2; exit 2; }; clone_source="$2"; shift ;;
    --drop) drop_db=1 ;;
    --api) api_flag=1 ;;
    --app) app_flag=1 ;;
    *) echo "Cementra May 2026 DB guard FAILED: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done

python3 - "$EXPECTED_DB" "$create_template0" "$clone_source" "$drop_db" <<'PY'
import os, sys
from urllib.parse import urlsplit, unquote
expected, template0, source, drop = sys.argv[1], int(sys.argv[2]), sys.argv[3], int(sys.argv[4])
allow = {'tajwal_qa_cem05_202605','tajwal_qa_cem05_202605_snap_p0','tajwal_qa_cem05_202605_snap_smoke_actions','tajwal_qa_cem05_202605_snap_world','tajwal_qa_cem05_202605_snap_imported','tajwal_qa_cem05_202605_snap_sheets_approved','tajwal_qa_cem05_202605_snap_computed','tajwal_qa_cem05_202605_snap_sheets_approved_r2','tajwal_qa_cem05_202605_snap_computed_r2','tajwal_qa_cem05_202605_snap_computed_r2_seq2'}
if os.environ.get('QA_EXPECTED_DB') != expected or os.environ.get('TAJWAL_E2E_EXPECTED_DB') != expected:
    raise SystemExit('Cementra May 2026 DB guard FAILED: expected DB environment mismatch')
for name, value in os.environ.items():
    if name == 'DATABASE_URL' or name.endswith('_DATABASE_URL'):
        if value.startswith(('postgres://','postgresql://')):
            db = unquote(urlsplit(value).path.lstrip('/').split('/',1)[0])
            if db != expected: raise SystemExit(f'Cementra May 2026 DB guard FAILED: {name} points to a different database')
url = urlsplit(os.environ.get('DATABASE_URL',''))
if url.scheme not in ('postgres','postgresql'):
    raise SystemExit('Cementra May 2026 DB guard FAILED: DATABASE_URL is missing or not PostgreSQL')
for name, want in (('PGHOST',url.hostname or ''),('PGPORT',str(url.port or 5432)),('PGUSER',unquote(url.username or ''))):
    if os.environ.get(name) and os.environ[name] != want: raise SystemExit(f'Cementra May 2026 DB guard FAILED: {name} does not match DATABASE_URL')
maintenance = bool(template0 or source or drop)
if os.environ.get('PGDATABASE') != ('postgres' if maintenance else expected):
    raise SystemExit('Cementra May 2026 DB guard FAILED: PGDATABASE does not match the guarded target')
if os.environ.get('POSTGRES_DB') != expected:
    raise SystemExit('Cementra May 2026 DB guard FAILED: POSTGRES_DB does not match the guarded target')
if any(os.environ.get(name) for name in ('PGSERVICE','PGHOSTADDR','PGSERVICEFILE')):
    raise SystemExit('Cementra May 2026 DB guard FAILED: libpq service/host overrides are prohibited')
if template0:
    if expected != 'tajwal_qa_cem05_202605' or os.environ.get('QA_DB_CREATE_TARGET') != expected or os.environ.get('QA_DB_CREATE_TEMPLATE') != 'template0':
        raise SystemExit('Cementra May 2026 DB guard FAILED: template0 create target mismatch')
if source:
    snapshot_from_working = expected == 'tajwal_qa_cem05_202605_snap_p0' and source == 'tajwal_qa_cem05_202605'
    world_from_working = expected == 'tajwal_qa_cem05_202605_snap_world' and source == 'tajwal_qa_cem05_202605'
    smoke_from_p0 = expected == 'tajwal_qa_cem05_202605_snap_smoke_actions' and source == 'tajwal_qa_cem05_202605_snap_p0'
    imported_from_working = expected == 'tajwal_qa_cem05_202605_snap_imported' and source == 'tajwal_qa_cem05_202605'
    sheets_from_working = expected == 'tajwal_qa_cem05_202605_snap_sheets_approved' and source == 'tajwal_qa_cem05_202605'
    computed_from_working = expected == 'tajwal_qa_cem05_202605_snap_computed' and source == 'tajwal_qa_cem05_202605'
    sheets_r2_from_working = expected == 'tajwal_qa_cem05_202605_snap_sheets_approved_r2' and source == 'tajwal_qa_cem05_202605'
    computed_r2_from_working = expected == 'tajwal_qa_cem05_202605_snap_computed_r2' and source == 'tajwal_qa_cem05_202605'
    computed_r2_seq2_from_working = expected == 'tajwal_qa_cem05_202605_snap_computed_r2_seq2' and source == 'tajwal_qa_cem05_202605'
    allowed_clone = snapshot_from_working or world_from_working or smoke_from_p0 or imported_from_working or sheets_from_working or computed_from_working or sheets_r2_from_working or computed_r2_from_working or computed_r2_seq2_from_working
    if not allowed_clone or os.environ.get('QA_DB_CREATE_TARGET') != expected or os.environ.get('QA_DB_CREATE_TEMPLATE') != source or source not in allow:
        raise SystemExit('Cementra May 2026 DB guard FAILED: clone target/template mismatch')
if drop:
    disposable_smoke = expected == 'tajwal_qa_cem05_202605_snap_smoke_actions' and os.environ.get('QA_DB_DROP_REASON') == 'action-smoke-complete'
    if not disposable_smoke or os.environ.get('QA_DB_DROP_TARGET') != expected:
        raise SystemExit('Cementra May 2026 DB guard FAILED: drop target/reason is not the explicitly allowed smoke cleanup')
PY

if (( api_flag )); then
  status="$(curl -sS --max-time 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${CEM05_API_PORT}/api/health" || true)"
  [[ "$status" =~ ^2[0-9][0-9]$ ]] || { echo 'Cementra May 2026 DB guard FAILED: API health check is not 2xx.' >&2; exit 1; }
fi
if (( app_flag )); then
  headers_and_status="$(curl -sS --max-time 3 -D - -o /dev/null -w $'\n%{http_code}' "http://127.0.0.1:${CEM05_APP_PORT}/api/health" || true)"
  status="${headers_and_status##*$'\n'}"
  upstream="$(printf '%s\n' "$headers_and_status" | awk 'tolower($1)=="x-qa-upstream-port:" {gsub("\r", "", $2); print $2}' | tail -n 1)"
  [[ "$status" =~ ^2[0-9][0-9]$ && "$upstream" == "$CEM05_API_PORT" ]] || { echo 'Cementra May 2026 DB guard FAILED: app proxy health/upstream check failed.' >&2; exit 1; }
fi
printf 'Cementra May 2026 DB guard PASS database=%s api_port=%s app_port=%s\n' "$EXPECTED_DB" "${CEM05_API_PORT:-3600}" "${CEM05_APP_PORT:-4773}"

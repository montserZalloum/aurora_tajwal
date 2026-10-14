#!/usr/bin/env bash
set -euo pipefail
EXPECTED_DB="${QA_EXPECTED_DB:-}"
ALLOWLIST=(tajwal_qa_cemo05_202605 tajwal_qa_cemo05_202605_snap_p0 tajwal_qa_cemo05_202605_snap_smoke_actions tajwal_qa_cemo05_202605_snap_world tajwal_qa_cemo05_202605_snap_imported tajwal_qa_cemo05_202605_snap_sheets_approved tajwal_qa_cemo05_202605_snap_computed)
allowed() { local item; for item in "${ALLOWLIST[@]}"; do [[ "$item" == "$1" ]] && return 0; done; return 1; }
allowed "$EXPECTED_DB" || { echo 'CEMO05 stage2 DB guard FAILED: database is outside the exact allowlist.' >&2; exit 1; }
[[ "${TAJWAL_E2E_EXPECTED_DB:-}" == "$EXPECTED_DB" && "${CEMO05_EXPECTED_DB:-}" == "$EXPECTED_DB" ]] || { echo 'CEMO05 stage2 DB guard FAILED: expected DB variables do not match.' >&2; exit 1; }
python3 - "$EXPECTED_DB" <<'PY'
import os,sys
from urllib.parse import urlsplit,unquote
expected=sys.argv[1]
if os.environ.get('QA_EXPECTED_DB') != expected or os.environ.get('TAJWAL_E2E_EXPECTED_DB') != expected or os.environ.get('CEMO05_EXPECTED_DB') != expected:
    raise SystemExit('CEMO05 stage2 DB guard FAILED: expected DB environment mismatch')
for name,value in os.environ.items():
    if name=='DATABASE_URL' or name.endswith('_DATABASE_URL'):
        if value.startswith(('postgres://','postgresql://')):
            actual=unquote(urlsplit(value).path.lstrip('/').split('/',1)[0])
            if actual != expected: raise SystemExit(f'CEMO05 stage2 DB guard FAILED: {name} points to another database')
if os.environ.get('PGDATABASE') != expected or os.environ.get('POSTGRES_DB') != expected:
    raise SystemExit('CEMO05 stage2 DB guard FAILED: PGDATABASE/POSTGRES_DB do not match the exact target')
if any(os.environ.get(name) for name in ('PGSERVICE','PGHOSTADDR','PGSERVICEFILE')):
    raise SystemExit('CEMO05 stage2 DB guard FAILED: libpq service/host overrides are prohibited')
PY
printf 'CEMO05 stage2 DB guard PASS database=%s api_port=%s app_port=%s\n' "$EXPECTED_DB" "${CEMO05_API_PORT:-3610}" "${CEMO05_APP_PORT:-4783}"

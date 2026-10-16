#!/usr/bin/env bash
set -euo pipefail

EXPECTED_DB="${QA_EXPECTED_DB:-}"
[[ "$EXPECTED_DB" == tajwal_qa_gfva_* ]] || { echo 'GF verify A database guard FAILED: QA_EXPECTED_DB is outside the lane prefix.' >&2; exit 1; }
[[ "${TAJWAL_E2E_EXPECTED_DB:-}" == "$EXPECTED_DB" ]] || { echo 'GF verify A database guard FAILED: expected database values do not match.' >&2; exit 1; }

maintenance=0
template=''
while (($#)); do
  case "$1" in
    --maintenance) maintenance=1 ;;
    --clone-from) (($# >= 2)) || { echo '--clone-from needs a source database.' >&2; exit 2; }; template="$2"; shift ;;
    *) echo "GF verify A database guard FAILED: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done

python3 - "$EXPECTED_DB" "$maintenance" "$template" <<'PY'
import os, sys
from urllib.parse import urlsplit, unquote
expected, maintenance, template = sys.argv[1], int(sys.argv[2]), sys.argv[3]
allowed_sources = {
    'tajwal_qa_gold05_202605_snap_computed_r2',
    'tajwal_qa_gold05_202605_snap_imported',
    'tajwal_qa_gold05_202605_snap_sheets_approved',
    'tajwal_qa_gas05_202605_snap_sheets_approved',
    'tajwal_qa_jpmc_202607_snap_sheets_approved',
    'tajwal_qa_jpmc_202607_snap_imported',
    'tajwal_qa_maint05_202605_snap_sheets_approved',
    'tajwal_qa_maint05_202605_snap_computed_r2',
    'tajwal_qa_maint05_202605_snap_world2',
    'tajwal_qa_phosphate_snap_sheets_approved',
    'tajwal_qa_phosphate_snap_attendance_imported',
    'tajwal_qa_phosphate_snap_closed',
    'tajwal_qa_gas05_202605_snap_imported',
    'tajwal_qa_gas05_202605_snap_world',
    'tajwal_qa_shut0405_202605_snap_sheets_approved',
    'tajwal_qa_shut0405_202605_snap_world',
    'tajwal_qa_cemo_202607_snap_sheets_approved_wc',
}
if os.environ.get('QA_EXPECTED_DB') != expected or os.environ.get('TAJWAL_E2E_EXPECTED_DB') != expected:
    raise SystemExit('GF verify A database guard FAILED: expected DB environment mismatch')
url = urlsplit(os.environ.get('DATABASE_URL', ''))
if url.scheme not in ('postgres', 'postgresql') or unquote(url.path.lstrip('/').split('/', 1)[0]) != expected:
    raise SystemExit('GF verify A database guard FAILED: DATABASE_URL is not the expected lane clone')
for name, value in os.environ.items():
    if (name == 'DATABASE_URL' or name.endswith('_DATABASE_URL')) and value.startswith(('postgres://', 'postgresql://')):
        actual = unquote(urlsplit(value).path.lstrip('/').split('/', 1)[0])
        if actual != expected:
            raise SystemExit(f'GF verify A database guard FAILED: {name} points outside the lane clone')
if os.environ.get('PGDATABASE') != ('postgres' if maintenance else expected):
    raise SystemExit('GF verify A database guard FAILED: PGDATABASE does not match the guarded operation')
if os.environ.get('POSTGRES_DB') != expected:
    raise SystemExit('GF verify A database guard FAILED: POSTGRES_DB does not match the guarded clone')
if any(os.environ.get(name) for name in ('PGSERVICE', 'PGHOSTADDR', 'PGSERVICEFILE')):
    raise SystemExit('GF verify A database guard FAILED: libpq service/host overrides are prohibited')
if template:
    if template not in allowed_sources or os.environ.get('QA_DB_CREATE_TARGET') != expected or os.environ.get('QA_DB_CREATE_TEMPLATE') != template:
        raise SystemExit('GF verify A database guard FAILED: clone source/target is not allowlisted')
PY

if ((maintenance)); then
  [[ -n "$template" ]] || { echo 'GF verify A database guard FAILED: maintenance is only allowed for an explicit clone.' >&2; exit 1; }
fi
if [[ -n "$template" ]]; then
  printf 'GF verify A database guard PASS clone_target=%s source=%s\n' "$EXPECTED_DB" "$template"
else
  printf 'GF verify A database guard PASS database=%s api_port=%s app_port=%s\n' "$EXPECTED_DB" "${GFVA_API_PORT:-3741}" "${GFVA_APP_PORT:-4941}"
fi

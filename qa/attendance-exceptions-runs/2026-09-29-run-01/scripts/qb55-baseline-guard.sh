#!/usr/bin/env bash
set -euo pipefail
[[ "${QA_EXPECTED_DB:-}" == tajwal_qa_att_r01_b_baseline && "${QA_API_PORT:-}" == 3701 && "${QA_APP_PORT:-}" == 4874 ]] || { echo 'Baseline target/ports mismatch' >&2; exit 1; }
python3 - <<'PY'
import os,sys
from urllib.parse import urlsplit
db='tajwal_qa_att_r01_b_baseline'
urls=[(k,v) for k,v in os.environ.items() if v.startswith(('postgres://','postgresql://'))]
if not urls or any(urlsplit(v).path.lstrip('/')!=db for k,v in urls):sys.exit('Baseline database URL guard failed')
PY
actual="$(psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_database()')"
[[ "$actual" == "$QA_EXPECTED_DB" ]] || { echo 'Baseline connection guard failed' >&2; exit 2; }
echo 'Baseline guard OK: isolated clone, API 3701, app 4874'

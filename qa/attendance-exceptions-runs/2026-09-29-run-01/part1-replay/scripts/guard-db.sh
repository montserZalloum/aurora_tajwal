#!/usr/bin/env bash
set -euo pipefail
EXPECTED=tajwal_qa_e2elib_replay
[[ "${QA_EXPECTED_DB:-}" == "$EXPECTED" ]] || { echo "DB guard FAILED: QA_EXPECTED_DB must be $EXPECTED" >&2; exit 1; }
[[ "${QA_API_PORT:-}" == 3820 && "${QA_APP_PORT:-}" == 4993 ]] || { echo 'DB guard FAILED: ports must be API 3820 and app 4993' >&2; exit 1; }
python3 - <<'PYGUARD'
import os,sys
from urllib.parse import urlsplit
expected='tajwal_qa_e2elib_replay'
urls=[(n,v) for n,v in os.environ.items() if v.startswith(('postgres://','postgresql://'))]
if not any(n=='DATABASE_URL' for n,_ in urls):
 print('DB guard FAILED: DATABASE_URL missing',file=sys.stderr);sys.exit(1)
for name,value in urls:
 db=urlsplit(value).path.lstrip('/').split('/',1)[0].split('?')[0]
 if db!=expected:
  print(f'DB guard FAILED: {name} does not target the lane database',file=sys.stderr);sys.exit(1)
for name in ('PGDATABASE','POSTGRES_DB'):
 if os.environ.get(name,expected)!=expected:
  print(f'DB guard FAILED: {name} does not target the lane database',file=sys.stderr);sys.exit(1)
PYGUARD
if [[ -n "${1:-}" ]]; then
  actual="$(PGAPPNAME=l2a-guard psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'select current_database()')"
  [[ "$actual" == "$EXPECTED" ]] || { echo 'DB guard FAILED: active database mismatch' >&2; exit 1; }
fi
echo "DB guard OK: database=$EXPECTED API_PORT=3820 APP_PORT=4993"

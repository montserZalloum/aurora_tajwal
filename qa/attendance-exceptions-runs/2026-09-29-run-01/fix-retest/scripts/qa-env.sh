#!/usr/bin/env bash
set -euo pipefail
DB=${1:?usage: qa-env.sh <database> <api-port> <app-port>}
API=${2:?}
APP=${3:?}
case "$DB" in tajwal_qa_qp1rt_att|tajwal_qa_qp1rt_pay) ;; *) echo 'Refusing unexpected QA database' >&2; exit 1;; esac
case "$API:$APP" in 3830:5003|3831:5004) ;; *) echo 'Refusing unexpected QA ports' >&2; exit 1;; esac
set -a
source /Users/montaser/projects/corex-customers/tajwal/.env
set +a
export QA_EXPECTED_DB="$DB" TAJWAL_E2E_EXPECTED_DB="$DB" TAJWAL_E2E_WORKTREE=/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1rt
export TAJWAL_E2E_RUN_DIR=/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/fix-retest
export TAJWAL_E2E_API_PORT="$API" TAJWAL_E2E_APP_PORT="$APP" QA_API_PORT="$API" QA_APP_PORT="$APP" PGDATABASE="$DB" POSTGRES_DB="$DB" TZ=Asia/Amman
if [[ -z "${DATABASE_URL:-}" ]]; then echo 'DATABASE_URL missing' >&2; exit 1; fi
while IFS= read -r assignment; do eval "$assignment"; done < <(python3 - "$DB" <<'PY'
import os, shlex, sys
from urllib.parse import urlsplit, urlunsplit
expected=sys.argv[1]
for name,value in os.environ.items():
    if value.startswith(('postgres://','postgresql://')):
        p=urlsplit(value)
        print('export '+name+'='+shlex.quote(urlunsplit((p.scheme,p.netloc,'/'+expected,p.query,p.fragment))))
PY
)

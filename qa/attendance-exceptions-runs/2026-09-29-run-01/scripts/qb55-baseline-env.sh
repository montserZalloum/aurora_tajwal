#!/usr/bin/env bash
set -euo pipefail
RUN_DIR=/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01
. "$RUN_DIR/scripts/qa-env.sh"
eval "$(python3 -c 'import os,shlex; from urllib.parse import urlsplit,urlunsplit; db="tajwal_qa_att_r01_b_baseline"; [(lambda p,n: print("export "+n+"="+shlex.quote(urlunsplit((p.scheme,p.netloc,"/"+db,p.query,p.fragment)))))(urlsplit(v),n) for n,v in os.environ.items() if v.startswith(("postgres://","postgresql://"))]')"
export QA_EXPECTED_DB=tajwal_qa_att_r01_b_baseline
export PGDATABASE="$QA_EXPECTED_DB"
export POSTGRES_DB="$QA_EXPECTED_DB"
export PORT=3701 QA_API_PORT=3701 QA_APP_PORT=4874
export TAJWAL_E2E_WORKTREE=/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1
export TAJWAL_E2E_RUN_DIR="$RUN_DIR/baseline"
export TAJWAL_E2E_EXPECTED_DB="$QA_EXPECTED_DB"
export TAJWAL_E2E_API_PORT=3701 TAJWAL_E2E_APP_PORT=4874
export PGAPPNAME=qp1-baseline-api-3701

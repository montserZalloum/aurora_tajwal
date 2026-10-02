#!/usr/bin/env bash
# Source before every L2a DB command or QA stack process.
set -a
. "/Users/montaser/projects/corex-customers/tajwal/.env"
set +a

export QA_EXPECTED_DB=tajwal_qa_e2elib_replay
if [[ -z "${DATABASE_URL:-}" ]]; then
  echo 'L2a environment error: DATABASE_URL is missing after loading the repo .env' >&2
  return 1 2>/dev/null || exit 1
fi

# Repoint all exported PostgreSQL URLs to this lane's clone without printing credentials.
eval "$(python3 -c 'import os,shlex; from urllib.parse import urlsplit,urlunsplit; expected="tajwal_qa_e2elib_replay"; [(lambda p,n: print("export "+n+"="+shlex.quote(urlunsplit((p.scheme,p.netloc,"/"+expected,p.query,p.fragment)))))(urlsplit(v),n) for n,v in os.environ.items() if v.startswith(("postgres://","postgresql://"))]')"
eval "$(python3 -c 'import os,shlex; from urllib.parse import urlsplit,unquote,parse_qs; p=urlsplit(os.environ["DATABASE_URL"]); values={"PGHOST":p.hostname or "","PGPORT":str(p.port or 5432),"PGUSER":unquote(p.username or ""),"PGPASSWORD":unquote(p.password or "")}; q=parse_qs(p.query); values.update({"PGSSLMODE":q["sslmode"][0]} if "sslmode" in q else {}); [print("export "+n+"="+shlex.quote(v)) for n,v in values.items()]')"

export PGDATABASE="$QA_EXPECTED_DB"
export POSTGRES_DB="$QA_EXPECTED_DB"
export PORT=3820
export QA_API_PORT=3820
export QA_APP_PORT=4993
export TAJWAL_E2E_API_PORT=3820
export TAJWAL_E2E_APP_PORT=4993
export TAJWAL_E2E_WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1"
export TAJWAL_E2E_RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/part1-replay"
export TZ=Asia/Amman
unset CLASSIFICATION_REQUEST_AUTO_DRAIN_DISABLED

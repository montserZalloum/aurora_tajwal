#!/usr/bin/env bash
set -euo pipefail
WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r02-prep"
[[ -f "$WORKTREE/.env" ]] || { echo 'test clone env missing' >&2; exit 1; }
set -a
. "$WORKTREE/.env"
set +a
export TEST_DATABASE_URL="$(python3 - "$DATABASE_URL" <<'PYURL'
import sys
from urllib.parse import urlsplit, urlunsplit
source = urlsplit(sys.argv[1])
if source.scheme not in ('postgres', 'postgresql'):
    raise SystemExit('TEST_DATABASE_URL source is not PostgreSQL')
print(urlunsplit((source.scheme, source.netloc, '/tajwal_test_r02code_b6', source.query, source.fragment)))
PYURL
)"
[[ "${TEST_DATABASE_URL##*/}" == tajwal_test_r02code_b6 ]] || { echo 'test DB guard failed' >&2; exit 1; }
exec rtk proxy pnpm -C "$WORKTREE/api" exec vitest run "$@"

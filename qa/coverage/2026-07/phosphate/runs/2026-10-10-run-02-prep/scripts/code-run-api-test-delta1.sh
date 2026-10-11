#!/usr/bin/env bash
set -euo pipefail

WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r02-prep"
RUN_DIR="$WORKTREE/qa/coverage/2026-07/phosphate/runs/2026-10-10-run-02-prep"
RESULT="${1:-}"
case "$RESULT" in
  red|green) ;;
  *) echo 'Delta 1 test runner expects red or green' >&2; exit 1 ;;
esac
[[ -f "$WORKTREE/.env" ]] || { echo 'test clone env missing' >&2; exit 1; }
set -a
. "$WORKTREE/.env"
set +a
export TEST_DATABASE_URL="$(python3 - "$TEST_DATABASE_URL" <<'PYURL'
import sys
from urllib.parse import urlsplit, urlunsplit
source = urlsplit(sys.argv[1])
if source.scheme not in ('postgres', 'postgresql'):
    raise SystemExit('TEST_DATABASE_URL source is not PostgreSQL')
print(urlunsplit((source.scheme, source.netloc, '/tajwal_test_r02code_delta1', source.query, source.fragment)))
PYURL
)"
[[ "${TEST_DATABASE_URL##*/}" == tajwal_test_r02code_delta1 ]] || { echo 'delta1 test DB guard failed' >&2; exit 1; }

LOG_PATH="$RUN_DIR/data/delta1-${RESULT}-api-spec.txt"
set +e
pnpm -C "$WORKTREE/api" exec vitest run test/gates/p5/settlement-components-rerun-carry.spec.ts 2>&1 | tee "$LOG_PATH"
test_status=${PIPESTATUS[0]}
set -e
printf '\nEXIT_CODE=%s\n' "$test_status" >> "$LOG_PATH"
exit "$test_status"

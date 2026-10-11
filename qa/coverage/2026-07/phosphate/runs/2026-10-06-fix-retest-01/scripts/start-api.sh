#!/usr/bin/env bash
# Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01"
. "$RUN_DIR/scripts/qa-env.sh" "${1:?choose a or b}"
"$RUN_DIR/scripts/guard-db.sh" db
export NODE_ENV=production PGAPPNAME="qa-api-$PORT"
printf '%s\n' "$$" >"$QA_API_PID_FILE"
exec node "$WORKTREE/api/dist/src/main.js"

#!/usr/bin/env bash
# Build under test: 856c5c9a234779cbc2426bc833e1d1c2abe7642d
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01"
. "$RUN_DIR/scripts/qa-env-r2.sh" "${1:?choose a or b}"
"$RUN_DIR/scripts/guard-db-r2.sh" db
export NODE_ENV=production PGAPPNAME="qa-api-r2-$PORT"
printf '%s\n' "$$" >"$QA_API_PID_FILE"
exec node "$WORKTREE/api/dist/src/main.js"

#!/usr/bin/env bash
# Build under test: e1b6d02813ef6aceb18c6eb7553f782fa4c6a8e4
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01"
. "$RUN_DIR/scripts/qa-env-r3.sh" "${1:?choose a or b}"
"$RUN_DIR/scripts/guard-db-r3.sh" db
export NODE_ENV=production PGAPPNAME="qa-api-r3-$PORT"
printf '%s\n' "$$" >"$QA_API_PID_FILE"
exec node "$WORKTREE/api/dist/src/main.js"

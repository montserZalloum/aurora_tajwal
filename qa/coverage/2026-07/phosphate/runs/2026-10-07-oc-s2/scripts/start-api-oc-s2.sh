#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-07-oc-s2"
. "$RUN_DIR/scripts/qa-env-oc-s2.sh"
"$RUN_DIR/scripts/guard-db-oc-s2.sh" db
export NODE_ENV=production PGAPPNAME="qa-api-oc-s2-$PORT"
printf '%s\n' "$$" >"$QA_API_PID_FILE"
exec node "$WORKTREE/api/dist/src/main.js"

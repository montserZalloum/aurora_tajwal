#!/usr/bin/env bash
# Build under test: 856c5c9a234779cbc2426bc833e1d1c2abe7642d
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01"
. "$RUN_DIR/scripts/qa-env-r2.sh" "${1:?choose a or b}"
"$RUN_DIR/scripts/guard-db-r2.sh" db
printf '%s\n' "$$" >"$QA_APP_PID_FILE"
exec node /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/scripts/serve-app.mjs

#!/usr/bin/env bash
# Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july"
. "$RUN_DIR/scripts/qa-env.sh"
"$RUN_DIR/scripts/guard-db.sh" db
export PGAPPNAME=qa-app-e20jul
printf '%s\n' "$$" > "$QA_APP_PID_FILE"
exec node /Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/scripts/serve-app.mjs

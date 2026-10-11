#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-07-oc-s2"
. "$RUN_DIR/scripts/qa-env-oc-s2.sh"
"$RUN_DIR/scripts/guard-db-oc-s2.sh" db
printf '%s\n' "$$" >"$QA_APP_PID_FILE"
exec node "$RUN_DIR/scripts/serve-app-oc-s2.mjs"

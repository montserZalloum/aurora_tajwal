#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01"
. "$RUN_DIR/scripts/qa-env.sh"
owners="$(lsof -nP -t -iTCP:3500 -sTCP:LISTEN 2>/dev/null | sort -u || true)"
[[ -z "$owners" ]] || { echo 'Refusing to start API: port 3500 is already occupied.' >&2; exit 1; }
mkdir -p "$RUN_DIR/logs"
echo "$$" > "$QA_API_PID_FILE"
exec node "$WORKTREE/api/dist/src/main.js" >>"$RUN_DIR/logs/api-3500.log" 2>&1

#!/usr/bin/env bash
set -euo pipefail

RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01"
API_DIR="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/api"
api_listeners="$(lsof -nP -t -iTCP:3700 -sTCP:LISTEN 2>/dev/null | sort -u || true)"
if [[ -n "$api_listeners" ]]; then
  echo "Start refused: port 3700 is already owned by PID(s) $api_listeners" >&2
  exit 2
fi

cd "$API_DIR"
printf '%s\n' "$$" > "$RUN_DIR/data/api.pid"
printf '%s\n' "$$" > "$RUN_DIR/data/api-launcher.pid"
chmod 600 "$RUN_DIR/data/api.pid" "$RUN_DIR/data/api-launcher.pid"
exec >> "$RUN_DIR/data/api.log" 2>&1
exec "$RUN_DIR/scripts/qa-run.sh" --api-start node dist/src/main.js

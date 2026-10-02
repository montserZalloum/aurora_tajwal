#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01"
pid_file="$RUN_DIR/data/api.pid"
[[ -s "$pid_file" ]] || { echo 'Stop refused: API PID file missing' >&2; exit 2; }
api_pid="$(tr -d '[:space:]' < "$pid_file")"
listeners="$(lsof -nP -t -iTCP:3700 -sTCP:LISTEN 2>/dev/null | sort -u || true)"
[[ "$listeners" == "$api_pid" ]] || { echo 'Stop refused: port 3700 is not owned only by the recorded QP-1 PID' >&2; exit 3; }
printf 'stopped_pid=%s\nport=3700\n' "$api_pid" > "$RUN_DIR/data/QA12-api-stop.txt"
kill -TERM "$api_pid"
for _ in {1..60}; do
  listeners="$(lsof -nP -t -iTCP:3700 -sTCP:LISTEN 2>/dev/null | sort -u || true)"
  [[ -z "$listeners" ]] && break
  [[ "$listeners" == "$api_pid" ]] || { echo 'Stop failed: another process appeared on port 3700' >&2; exit 4; }
  sleep 0.25
done
[[ -z "$(lsof -nP -t -iTCP:3700 -sTCP:LISTEN 2>/dev/null || true)" ]] || { echo 'Stop timed out waiting for port 3700' >&2; exit 5; }
rm -f "$pid_file"
chmod 600 "$RUN_DIR/data/QA12-api-stop.txt"
echo "QP-1 API stopped cleanly (PID $api_pid); app on 4873 left running."

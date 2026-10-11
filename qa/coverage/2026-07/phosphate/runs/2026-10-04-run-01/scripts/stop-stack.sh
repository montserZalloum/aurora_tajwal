#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01"
. "$RUN_DIR/scripts/qa-env.sh"
# Prove both services belong to this isolated stack while both health checks work.
"$RUN_DIR/scripts/guard-db.sh" --api --app
for spec in "4673:$QA_APP_PID_FILE:app" "3500:$QA_API_PID_FILE:api"; do
  IFS=: read -r port pid_file kind <<<"$spec"
  if [[ ! -s "$pid_file" ]]; then continue; fi
  pid="$(tr -d '[:space:]' < "$pid_file")"
  listener="$(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null | sort -u || true)"
  if [[ "$listener" == "$pid" ]]; then
    "$RUN_DIR/scripts/guard-db.sh" "--$kind"
    kill "$pid"
    for _ in $(seq 1 30); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 1
    done
    rm -f "$pid_file"
  else
    echo "Stop skipped for $kind: pid file does not own port $port." >&2
  fi
done
printf 'Stopped only listeners recorded for tajwal_qa_phosphate.\n'

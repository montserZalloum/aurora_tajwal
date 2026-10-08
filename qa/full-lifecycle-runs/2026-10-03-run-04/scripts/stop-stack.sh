#!/usr/bin/env bash
set -euo pipefail
HARNESS_DIR="/Users/montaser/projects/corex-customers/tajwal-qa-work/harness"
stop_run04_service() {
  kind="$1"
  if [[ "$kind" == "api" ]]; then port=3400; pid_file="$HARNESS_DIR/api-3400.pid"; else port=4573; pid_file="$HARNESS_DIR/app-4573.pid"; fi
  [[ -s "$pid_file" ]] || return 0
  pid="$(tr -d '[:space:]' < "$pid_file")"
  owner="$(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)"
  if [[ "$owner" != "$pid" ]]; then echo "Refusing to stop PID $pid: it does not exclusively own Run 04 port $port." >&2; return 1; fi
  if ! ps eww -p "$pid" -o command= | rg -Fq "TAJWAL_E2E_WORKTREE=/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04"; then
    echo "Refusing to stop PID $pid: its process environment does not identify the Run 04 worktree." >&2; return 1
  fi
  kill -TERM "$pid"
  for _ in $(seq 1 30); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
  if kill -0 "$pid" 2>/dev/null; then echo "Run 04 service PID $pid did not stop." >&2; return 1; fi
  rm -f "$pid_file"
  printf "Stopped Run 04 %s on port %s (PID %s)\n" "$kind" "$port" "$pid"
}
stop_run04_service api
stop_run04_service app

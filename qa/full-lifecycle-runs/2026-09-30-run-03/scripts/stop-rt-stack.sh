#!/usr/bin/env bash
set -euo pipefail
case "${1:-}" in closed|open) DB_CASE="$1" ;; *) echo 'Usage: stop-rt-stack.sh closed|open' >&2; exit 2 ;; esac
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03"
HARNESS_DIR="/Users/montaser/projects/corex-customers/tajwal-qa-work/harness"
bash "$RUN_DIR/scripts/qa-run-rt.sh" --db "$DB_CASE" --api --app true
for name in app-4474 api-3301; do
  file="$HARNESS_DIR/$name.pid"
  [[ -s "$file" ]] || continue
  pid="$(tr -d '[:space:]' < "$file")"
  command_line="$(ps eww -p "$pid" -o command= || true)"
  [[ "$command_line" == *'TAJWAL_E2E_WORKTREE=/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03rt'* ]] || { echo "Refusing to stop PID $pid: worktree identity did not match" >&2; exit 1; }
  kill "$pid"
  for _ in $(seq 1 20); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.25
  done
  kill -0 "$pid" 2>/dev/null && { echo "Retest process $pid did not stop" >&2; exit 1; }
  rm -f "$file"
  printf 'Stopped %s PID %s\n' "$name" "$pid"
done

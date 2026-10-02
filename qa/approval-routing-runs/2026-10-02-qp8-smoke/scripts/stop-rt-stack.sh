#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-02-qp8-smoke"
HARNESS_DIR="/Users/montaser/projects/corex-customers/tajwal-qa-work/harness"
bash "$RUN_DIR/scripts/qa-run.sh" --api --app true
for name in app-4883 api-3810; do
  file="$HARNESS_DIR/$name.pid"
  [[ -s "$file" ]] || continue
  pid="$(tr -d '[:space:]' < "$file")"
  command_line="$(ps eww -p "$pid" -o command= || true)"
  [[ "$command_line" == *'TAJWAL_E2E_WORKTREE=/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s'* ]] || { echo "Refusing to stop PID $pid: worktree identity did not match" >&2; exit 1; }
  session=qp8s-api
  [[ "$name" != app-4883 ]] || session=qp8s-app
  screen -S "$session" -X quit 2>/dev/null || true
  for _ in $(seq 1 20); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.25
  done
  if kill -0 "$pid" 2>/dev/null; then
    command_line="$(ps eww -p "$pid" -o command= || true)"
    [[ "$command_line" == *'TAJWAL_E2E_WORKTREE=/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s'* ]] || { echo "Refusing to stop PID $pid after Screen exit: worktree identity changed" >&2; exit 1; }
    kill "$pid"
    for _ in $(seq 1 20); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.25
    done
  fi
  kill -0 "$pid" 2>/dev/null && { echo "Process $pid did not stop" >&2; exit 1; }
  rm -f "$file"
  printf 'Stopped %s PID %s\n' "$name" "$pid"
done

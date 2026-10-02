#!/usr/bin/env bash
set -euo pipefail

RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03"
HARNESS_DIR="/Users/montaser/projects/corex-customers/tajwal-qa-work/harness"
WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03"

cd "$WORKTREE"
nohup "$RUN_DIR/scripts/qa-run.sh" --api-start node api/dist/src/main.js >>"$HARNESS_DIR/api-3300.log" 2>&1 &
api_pid=$!
printf '%s\n' "$api_pid" >"$HARNESS_DIR/api-3300.pid"
printf 'Started guarded API process %s on port 3300\n' "$api_pid"

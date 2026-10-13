#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET='tajwal_qa_amco_202607'
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
stack_started=0
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  if (( stack_started )); then "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || status=1; fi
  exit "$status"
}
trap cleanup EXIT INT TERM

"$SCRIPT_DIR/bootstrap-stack.sh"
"$SCRIPT_DIR/start-stack.sh" "$TARGET"
stack_started=1
pnpm -C "$WORKTREE/tools/e2e" exec tsx "$SCRIPT_DIR/verify-api-db.ts"
pnpm -C "$WORKTREE/tools/e2e" exec tsx "$SCRIPT_DIR/world-stage1.ts"
pnpm -C "$WORKTREE/tools/e2e" actions:smoke -- --only e3-contract-form >"$RUN_DIR/logs/action-smoke-e3-contract-form.log" 2>&1
cat "$RUN_DIR/logs/action-smoke-e3-contract-form.log"
"$SCRIPT_DIR/stop-stack.sh" "$TARGET"
stack_started=0
"$SCRIPT_DIR/smoke-e7-name.sh"
"$SCRIPT_DIR/snapshot-world.sh"
stack_started=0
printf 'AMCO stage 1 PASS; world snapshot created and all stacks stopped.\n'

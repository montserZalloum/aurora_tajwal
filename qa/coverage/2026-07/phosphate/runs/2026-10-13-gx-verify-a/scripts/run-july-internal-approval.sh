#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
WORKTREE="$(cd -- "$SCRIPT_DIR/../../../../../../.." && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
. "$SCRIPT_DIR/qa-env.sh" tajwal_qa_gx_a
"$SCRIPT_DIR/guard-db.sh" --api
"$SCRIPT_DIR/guard-db.sh" --app
cd "$WORKTREE"
rtk proxy pnpm -C tools/e2e exec tsx "$RUN_DIR/scripts/phos-gx-approve-july-internal.ts" 2>&1 | rtk proxy tee "$RUN_DIR/logs/july-approval-run.log"

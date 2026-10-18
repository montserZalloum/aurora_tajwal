#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET="${1:-tajwal_qa_gdpc_g88_june_carry}"
SCENARIO="${2:-}"
[[ "$TARGET" == tajwal_qa_gdpc_g88_june_carry || "$TARGET" == tajwal_qa_gdpc_g88_june_carry_retry ]] || { echo 'GDP-QAC scenario refused: target is not an explicitly assigned lane clone.' >&2; exit 1; }
case "$SCENARIO" in
  g88-prepare-setup.ts|g88-may.ts|g88-may-monthly.ts|g88-may-review.ts|g88-june-attendance.ts|g88-june-preflight.ts|g88-june-sheet-preflight.ts|g88-june-accept-roster.ts|g88-june-accept-all.ts|g88-june-sign-first.ts|g88-june-sign-rest.ts|g88-june-batch-head.ts|g88-june-head-one.ts|g88-june-approve-hr-first.ts|g88-june-approval-rest.ts|g88-june-client-rest.ts|g88-june-first-attempt-review.ts|g88-june.ts|g88-rerun.ts|g88-settle.ts|g88-downstream.ts|g88-p5-t7-downstream.ts) ;;
  *) echo 'GDP-QAC scenario refused: script name is not explicitly allowlisted.' >&2; exit 1 ;;
esac
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
rtk bash "$SCRIPT_DIR/guard-db.sh" "$TARGET" --api
rtk pnpm -C "$WORKTREE/tools/e2e" exec tsx "$SCRIPT_DIR/$SCENARIO"

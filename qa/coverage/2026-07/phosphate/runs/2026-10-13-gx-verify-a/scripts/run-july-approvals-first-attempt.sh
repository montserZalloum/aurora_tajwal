#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
WORKTREE="$(cd -- "$SCRIPT_DIR/../../../../../../.." && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
. "$SCRIPT_DIR/qa-env.sh" tajwal_qa_gx_a
"$SCRIPT_DIR/guard-db.sh" --api
"$SCRIPT_DIR/guard-db.sh" --app
INVITED_SECRET_FILE="$(rtk proxy mktemp "${TMPDIR:-/tmp}/gxqa-u171h.XXXXXX")"
trap 'rtk proxy rm -f "$INVITED_SECRET_FILE"' EXIT
rtk proxy chmod 600 "$INVITED_SECRET_FILE"
rtk proxy openssl rand -hex 32 > "$INVITED_SECRET_FILE"
unset TAJWAL_QA_INVITED_PASSWORD || true
export TAJWAL_QA_INVITED_PASSWORD_FILE="$INVITED_SECRET_FILE"
cd "$WORKTREE"
rtk proxy pnpm -C tools/e2e exec tsx "$RUN_DIR/scripts/phos-gx-approve-july-ready.ts" 2>&1 | rtk proxy tee "$RUN_DIR/logs/july-approval-run.log"

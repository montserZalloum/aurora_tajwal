#!/usr/bin/env bash
set -euo pipefail
WORKTREE="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r02-prep"
clone="${1:-}"
source "$WORKTREE/qa/coverage/2026-07/phosphate/runs/2026-10-10-run-02-prep/scripts/code-qa-env.sh" "$clone"
"$WORKTREE/qa/coverage/2026-07/phosphate/runs/2026-10-10-run-02-prep/scripts/code-guard-db.sh" db
exec pnpm -C "$WORKTREE/api" db:migrate

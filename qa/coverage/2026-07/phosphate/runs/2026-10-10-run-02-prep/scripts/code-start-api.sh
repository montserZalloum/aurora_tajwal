#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
DB_NAME="${1:-}"
. "$SCRIPT_DIR/code-qa-env.sh" "$DB_NAME"
"$SCRIPT_DIR/code-guard-db.sh" db
export NODE_ENV=production PGAPPNAME=qa-api-r02-code
printf '%s\n' "$$" > "$QA_API_PID_FILE"
exec node "$WORKTREE/api/dist/src/main.js"

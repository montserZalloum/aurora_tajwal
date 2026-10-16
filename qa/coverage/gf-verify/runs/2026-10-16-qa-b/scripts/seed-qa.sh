#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-}"
ROUND="${2:-1}"
[[ "$ROUND" =~ ^[1-2]$ ]] || { echo 'GF QA lane B seed round must be 1 or 2.' >&2; exit 1; }
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
bash "$SCRIPT_DIR/guard-db.sh" "$TARGET"
log="$RUN_DIR/logs/db-seed-qa-${TARGET}-run-${ROUND}.log"
env DATABASE_URL="$DATABASE_URL" QA_EXPECTED_DB="$TARGET" QA_SEED_PASSWORD="$SEED_DEFAULT_PASSWORD" \
  pnpm -C "$WORKTREE/api" db:seed:qa "$RUN_DIR/qa-org.json" >"$log" 2>&1
printf 'SEED PASS database=%s command=pnpm -C api db:seed:qa\n' "$TARGET"

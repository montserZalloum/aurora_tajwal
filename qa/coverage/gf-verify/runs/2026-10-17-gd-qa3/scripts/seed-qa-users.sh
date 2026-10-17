#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
"$SCRIPT_DIR/guard-db.sh" "$TARGET"

mkdir -p "$RUN_DIR/auth"
chmod 700 "$RUN_DIR/auth"
if [[ ! -s "$RUN_DIR/auth/seed-password" ]]; then
  openssl rand -hex 32 >"$RUN_DIR/auth/seed-password"
  chmod 600 "$RUN_DIR/auth/seed-password"
fi
seed_value="$(<"$RUN_DIR/auth/seed-password")"
QA_SEED_PASSWORD="$seed_value" SEED_DEFAULT_PASSWORD="$seed_value" pnpm -C "$WORKTREE/tools/e2e" exec tsx "$SCRIPT_DIR/seed-qa-users.ts"

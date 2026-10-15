#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET='tajwal_qa_shut0405_202605'
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
bash "$SCRIPT_DIR/guard-db.sh"
[[ -s "$RUN_DIR/data/qa-org.json" ]] || { echo 'SHUT0405 QA account seed refused: data/qa-org.json is missing.' >&2; exit 1; }
[[ -n "${SEED_DEFAULT_PASSWORD:-}" ]] || { echo 'SHUT0405 QA account seed refused: SEED_DEFAULT_PASSWORD is missing from the copied .env.' >&2; exit 1; }
[[ "$QA_EXPECTED_DB" == "$TARGET" ]] || { echo 'SHUT0405 QA account seed refused: QA_EXPECTED_DB does not match the isolated database.' >&2; exit 1; }
export QA_SEED_PASSWORD="$SEED_DEFAULT_PASSWORD"
pnpm -C "$WORKTREE/api" db:seed:qa "$RUN_DIR/data/qa-org.json" > "$RUN_DIR/data/qa-accounts-seed.json"
unset QA_SEED_PASSWORD
printf 'PASS SHUT0405 G-29 account-only QA seed database=%s manifest=%s output=data/qa-accounts-seed.json\n' "$TARGET" "$RUN_DIR/data/qa-org.json"

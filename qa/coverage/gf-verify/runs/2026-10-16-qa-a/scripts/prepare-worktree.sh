#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"

pnpm -C "$WORKTREE/packages/contracts" build >"$RUN_DIR/logs/contracts-build.log" 2>&1
pnpm -C "$WORKTREE/packages/seed-data" build >"$RUN_DIR/logs/seed-data-build.log" 2>&1
pnpm -C "$WORKTREE/api" build >"$RUN_DIR/logs/api-build.log" 2>&1
pnpm -C "$WORKTREE/app" build >"$RUN_DIR/logs/app-build.log" 2>&1
printf 'BUILD PASS worktree=%s\n' "$WORKTREE"

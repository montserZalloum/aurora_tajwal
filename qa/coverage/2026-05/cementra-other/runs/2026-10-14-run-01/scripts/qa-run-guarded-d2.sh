#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
EXPECTED="${1:-}"
shift || true
[[ -n "$EXPECTED" && $# -gt 0 ]] || { echo 'Usage: bash qa-run-guarded-d2.sh <exact database> <command> [args…]' >&2; exit 2; }
. "$SCRIPT_DIR/qa-env-d2.sh" "$EXPECTED"
bash "$SCRIPT_DIR/guard-db-d2.sh"
exec rtk "$@"

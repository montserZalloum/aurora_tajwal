#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
EXPECTED="${1:-}"
shift || true
[[ -n "$EXPECTED" && $# -gt 0 ]] || { echo 'Usage: bash qa-run-guarded-d3.sh <exact database> <command> [args…]' >&2; exit 2; }
. "$SCRIPT_DIR/qa-env-d3.sh" "$EXPECTED"
bash "$SCRIPT_DIR/guard-db-d3.sh"
exec rtk "$@"

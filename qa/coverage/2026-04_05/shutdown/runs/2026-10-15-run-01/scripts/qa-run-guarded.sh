#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
EXPECTED="${QA_EXPECTED_DB:-}"
[[ -n "$EXPECTED" ]] || { echo 'SHUT0405 April–May 2026 guarded psql wrapper refused: QA_EXPECTED_DB is missing.' >&2; exit 2; }
. "$SCRIPT_DIR/qa-env.sh" "$EXPECTED"
bash "$SCRIPT_DIR/guard-db.sh"
rtk "$@"

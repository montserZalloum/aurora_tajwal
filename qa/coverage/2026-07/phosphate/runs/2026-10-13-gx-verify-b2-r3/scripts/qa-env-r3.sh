#!/usr/bin/env bash
set -euo pipefail
R3_SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
R3_RUN_DIR="$(cd -- "$R3_SCRIPT_DIR/.." && pwd)"
. "$R3_RUN_DIR/../2026-10-13-gx-verify-b2/scripts/qa-env.sh" tajwal_qa_gx_b2
export TAJWAL_E2E_RUN_DIR="$R3_RUN_DIR"
export R3_RUN_DIR

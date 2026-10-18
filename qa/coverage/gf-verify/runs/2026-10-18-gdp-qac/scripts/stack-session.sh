#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-tajwal_qa_gdpc_g88_june_carry}"
rtk bash "$SCRIPT_DIR/bootstrap-stack.sh" "$TARGET"
printf 'GDP-QAC stack session held open; stop-stack.sh stops only this run’s recorded processes.\n'
while :; do sleep 60; done

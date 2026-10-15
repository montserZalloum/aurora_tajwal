#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-}"
[[ -n "$TARGET" ]] || { echo 'SHUT0405 detached stack start requires an exact allowlisted database name.' >&2; exit 2; }

# Give the long-lived stack launcher its own session so rtk/shell cleanup cannot
# terminate the API and app when this command returns.
python3 - "$SCRIPT_DIR" "$TARGET" <<'PY'
import os, sys
script_dir, target = sys.argv[1:]
os.setsid()
os.execv('/bin/bash', ['bash', f'{script_dir}/start-stack.sh', target])
PY

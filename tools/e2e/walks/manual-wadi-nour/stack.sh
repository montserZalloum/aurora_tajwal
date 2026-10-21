#!/usr/bin/env bash
set -euo pipefail
export TAJWAL_WALK_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec "$TAJWAL_WALK_DIR/../_presenter/stack.sh" "$@"

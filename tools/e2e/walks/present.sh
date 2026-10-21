#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
[[ $# -ge 1 ]] || { echo 'Usage: present.sh <walk-dir> [--check|--rehearse|--from=id|--auto|--show-setup]' >&2; exit 1; }
if [[ -d "$1" ]]; then export TAJWAL_WALK_DIR="$(cd -- "$1" && pwd)"; else export TAJWAL_WALK_DIR="$(cd -- "$ROOT/$1" && pwd)"; fi
shift
exec "$ROOT/_presenter/stack.sh" present "$@"

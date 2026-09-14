#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(git -C "${script_dir}/../../../.." rev-parse --show-toplevel)"

cd "${repo_root}"
runner=".gitnexus/run.cjs"
if [[ ! -f "${runner}" ]]; then
  exit 0
fi

lock_dir=".gitnexus/analyze-embeddings.lock"
if ! mkdir "${lock_dir}" 2>/dev/null; then
  exit 0
fi
trap 'rmdir "${lock_dir}"' EXIT

node "${runner}" analyze --embeddings

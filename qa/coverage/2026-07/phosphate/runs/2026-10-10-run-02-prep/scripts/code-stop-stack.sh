#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
for entry in "3560:$SCRIPT_DIR/api-3560.pid" "4733:$SCRIPT_DIR/app-4733.pid"; do
  port="${entry%%:*}"
  pid_file="${entry#*:}"
  if [[ -s "$pid_file" ]]; then
    pid="$(tr -d '[:space:]' < "$pid_file")"
    if kill -0 "$pid" 2>/dev/null; then kill "$pid"; fi
    for _ in {1..40}; do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.25
    done
    if kill -0 "$pid" 2>/dev/null; then kill -KILL "$pid"; fi
    rm -f "$pid_file"
  fi
  if lsof -nP -t -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "Port $port remains occupied by a process not owned by this lane." >&2
    lsof -nP -iTCP:"$port" -sTCP:LISTEN >&2 || true
    exit 1
  fi
  printf 'port %s clear\n' "$port"
done

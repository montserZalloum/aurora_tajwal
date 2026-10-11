#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01"
. "$RUN_DIR/scripts/qa-env.sh"
pid="$(tr -d '[:space:]' < "$QA_API_PID_FILE")"
owners="$(lsof -nP -t -iTCP:3500 -sTCP:LISTEN 2>/dev/null | sort -u || true)"
[[ "$owners" == "$pid" ]] || { echo 'Refusing to stop API: pid file does not uniquely own port 3500.' >&2; exit 1; }
python3 - "$pid" "$EXPECTED_DB" "$WORKTREE" <<'PY'
import re, subprocess, sys
from urllib.parse import unquote, urlsplit
pid, expected, worktree = sys.argv[1:]
result = subprocess.run(['ps', 'eww', '-p', pid, '-o', 'command='], capture_output=True, text=True)
command = result.stdout
match = re.search(r'(?:^|\s)DATABASE_URL=(postgres(?:ql)?://[^\s]+)', command)
db_ok = bool(match and unquote(urlsplit(match.group(1)).path.lstrip('/').split('/', 1)[0]) == expected)
port_ok = bool(re.search(r'(?:^|\s)PORT=3500(?:\s|$)', command))
worktree_ok = f'TAJWAL_E2E_WORKTREE={worktree}' in command
if result.returncode or not db_ok or not port_ok or not worktree_ok:
    raise SystemExit('Refusing to stop API: process did not prove the dedicated worktree, database, and port.')
PY
kill -TERM "$pid"
for _ in $(seq 1 60); do
  if [[ -z "$(lsof -nP -t -iTCP:3500 -sTCP:LISTEN 2>/dev/null || true)" ]]; then
    echo 'Stopped only the guarded Phosphate API on port 3500.'
    exit 0
  fi
  sleep 1
done
echo 'API did not release port 3500 after SIGTERM.' >&2
exit 1

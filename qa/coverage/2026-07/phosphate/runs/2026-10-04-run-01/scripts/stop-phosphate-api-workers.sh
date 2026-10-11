#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01"
. "$RUN_DIR/scripts/qa-env.sh"
python3 - "$WORKTREE" "$EXPECTED_DB" <<'PY'
import os, re, signal, subprocess, sys, time
from urllib.parse import unquote, urlsplit
worktree, expected = sys.argv[1:]
rows = subprocess.run(['ps', '-axo', 'pid='], capture_output=True, text=True, check=True).stdout.splitlines()
matched = []
for row in rows:
    pid = row.strip()
    if not pid.isdigit():
        continue
    result = subprocess.run(['ps', 'eww', '-p', pid, '-o', 'command='], capture_output=True, text=True)
    command = result.stdout
    if result.returncode or f'{worktree}/api/dist/src/main.js' not in command:
        continue
    match = re.search(r'(?:^|\s)DATABASE_URL=(postgres(?:ql)?://[^\s]+)', command)
    db_ok = bool(match and unquote(urlsplit(match.group(1)).path.lstrip('/').split('/', 1)[0]) == expected)
    port_ok = bool(re.search(r'(?:^|\s)PORT=3500(?:\s|$)', command))
    work_ok = f'TAJWAL_E2E_WORKTREE={worktree}' in command
    if not (db_ok and port_ok and work_ok):
        raise SystemExit('Refusing to stop an API process whose DB, port, or worktree cannot be verified.')
    matched.append(int(pid))
for pid in matched:
    os.kill(pid, signal.SIGTERM)
end = time.time() + 12
remaining = set(matched)
while remaining and time.time() < end:
    time.sleep(0.25)
    for pid in list(remaining):
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            remaining.remove(pid)
print({'verifiedPhosphateApiProcesses': len(matched), 'terminated': len(matched)-len(remaining), 'stillRunning': len(remaining)})
if remaining:
    raise SystemExit('Some verified Phosphate API processes did not exit after SIGTERM.')
PY

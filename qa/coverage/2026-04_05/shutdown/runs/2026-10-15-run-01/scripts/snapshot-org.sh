#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET='tajwal_qa_shut0405_202605'
SNAPSHOT='tajwal_qa_shut0405_202605_snap_org'
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"

# The template clone requires zero source connections. Stop only the processes whose
# PID files and process environment prove this worktree/DB/port ownership.
bash "$SCRIPT_DIR/stop-stack.sh" "$TARGET"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ -n "$(port_pids "$SHUT_API_PORT")" || -n "$(port_pids "$SHUT_APP_PORT")" ]]; then
  echo 'SHUT0405 _snap_org refused: a dedicated stack port remains occupied.' >&2
  exit 1
fi
connections="$(psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${TARGET}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "SHUT0405 _snap_org refused: $connections source connection(s) remain open." >&2; exit 1; }
existing="$(psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SNAPSHOT}'" | tr -d '\r\n')"
[[ "$existing" == 0 ]] || { echo "$SNAPSHOT already exists; refusing to overwrite it." >&2; exit 1; }

(
  . "$SCRIPT_DIR/qa-env.sh" "$SNAPSHOT"
  QA_DB_CREATE_TARGET="$SNAPSHOT" QA_DB_CREATE_TEMPLATE="$TARGET" PGDATABASE=postgres bash "$SCRIPT_DIR/guard-db.sh" --clone-from "$TARGET"
  PGDATABASE=postgres createdb --template="$TARGET" "$SNAPSHOT"
)
(
  . "$SCRIPT_DIR/qa-env.sh" "$SNAPSHOT"
  bash "$SCRIPT_DIR/guard-db.sh"
  pnpm -C "$WORKTREE/tools/e2e" exec tsx "$SCRIPT_DIR/stage1a-verify-org-snapshot.ts"
)
python3 - "$RUN_DIR/snapshots/${SNAPSHOT}.json" "$TARGET" "$SNAPSHOT" "$WORKTREE" <<'PY'
import json, subprocess, sys
from datetime import datetime, timezone
path, source, snapshot, worktree = sys.argv[1:]
rev = subprocess.run(['git', '-C', worktree, 'rev-parse', 'HEAD'], capture_output=True, text=True, check=True).stdout.strip()
with open(path, 'w', encoding='utf-8') as stream:
    json.dump({'snapshot': snapshot, 'stage': 'org', 'source_database': source,
               'git_rev': rev, 'created_at_utc': datetime.now(timezone.utc).isoformat()},
              stream, ensure_ascii=False, indent=2)
    stream.write('\n')
PY
printf 'PASS SHUT0405 ORG SNAPSHOT database=%s source=%s\n' "$SNAPSHOT" "$TARGET"

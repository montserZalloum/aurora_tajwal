#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
TARGET='tajwal_qa_tadamon_202607'
STAGE="${1:-}"
case "$STAGE" in
  world|imported|sheets_approved|computed) ;;
  *) echo 'Usage: bash snapshot-stage.sh {world|imported|sheets_approved|computed}' >&2; exit 2 ;;
esac
SNAPSHOT="tajwal_qa_tadamon_202607_snap_${STAGE}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
"$SCRIPT_DIR/stop-stack.sh" "$TARGET"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ -n "$(port_pids "$TAD_API_PORT")" || -n "$(port_pids "$TAD_APP_PORT")" ]]; then
  echo "Tadamon $STAGE snapshot refused: a dedicated stack port remains occupied." >&2
  exit 1
fi
connections="$(psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${TARGET}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "Tadamon $STAGE snapshot refused: $connections database connection(s) remain open." >&2; exit 1; }
existing="$(psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SNAPSHOT}'" | tr -d '\r\n')"
[[ "$existing" == 0 ]] || { echo "$SNAPSHOT already exists; stage snapshots are immutable." >&2; exit 1; }
(
  . "$SCRIPT_DIR/qa-env.sh" "$SNAPSHOT"
  QA_DB_CREATE_TARGET="$SNAPSHOT" QA_DB_CREATE_TEMPLATE="$TARGET" PGDATABASE=postgres "$SCRIPT_DIR/guard-db.sh" --clone-from "$TARGET"
  PGDATABASE=postgres createdb --template="$TARGET" "$SNAPSHOT"
)
(
  . "$SCRIPT_DIR/qa-env.sh" "$SNAPSHOT"
  "$SCRIPT_DIR/guard-db.sh"
  pnpm -C "$WORKTREE/tools/e2e" exec tsx "$SCRIPT_DIR/readback-stage.ts" "$STAGE"
)
python3 - "$RUN_DIR/snapshots/${SNAPSHOT}.json" "$STAGE" "$TARGET" "$SNAPSHOT" "$WORKTREE" <<'PY'
import json, subprocess, sys
from datetime import datetime, timezone
path, stage, source, snapshot, worktree = sys.argv[1:]
rev = subprocess.run(['git','-C',worktree,'rev-parse','HEAD'],capture_output=True,text=True,check=True).stdout.strip()
with open(path,'w',encoding='utf-8') as stream:
    json.dump({'snapshot':snapshot,'stage':stage,'source_database':source,'git_rev':rev,'created_at_utc':datetime.now(timezone.utc).isoformat()},stream,ensure_ascii=False,indent=2)
    stream.write('\n')
PY
printf 'TADAMON STAGE SNAPSHOT PASS stage=%s database=%s source=%s\n' "$STAGE" "$SNAPSHOT" "$TARGET"

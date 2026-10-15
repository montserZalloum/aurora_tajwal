#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
WORKING_DB='tajwal_qa_maint05_202605'
SNAPSHOT='tajwal_qa_maint05_202605_snap_world'
STAGE="${1:-}"
[[ "$STAGE" == world ]] || { echo 'Usage: bash snapshot-world.sh world' >&2; exit 2; }

. "$SCRIPT_DIR/qa-env.sh" "$WORKING_DB"
bash "$SCRIPT_DIR/guard-db.sh"
bash "$SCRIPT_DIR/stop-stack.sh" "$WORKING_DB"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
[[ -z "$(port_pids "$MAINT05_API_PORT")" && -z "$(port_pids "$MAINT05_APP_PORT")" ]] || {
  echo 'MAINT05 world snapshot refused: API 3640 or app 4813 remains occupied after stopping the owned stack.' >&2
  exit 1
}
connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${WORKING_DB}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "MAINT05 world snapshot refused: $connections working-database connection(s) remain open." >&2; exit 1; }
existing="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SNAPSHOT}'" | tr -d '\r\n')"
[[ "$existing" == 0 ]] || { echo "$SNAPSHOT already exists; MAINT05 snapshots are immutable." >&2; exit 1; }

. "$SCRIPT_DIR/qa-env.sh" "$SNAPSHOT"
QA_DB_CREATE_TARGET="$SNAPSHOT" QA_DB_CREATE_TEMPLATE="$WORKING_DB" PGDATABASE=postgres bash "$SCRIPT_DIR/guard-db.sh" --clone-from "$WORKING_DB"
PGDATABASE=postgres createdb --template="$WORKING_DB" "$SNAPSHOT"
bash "$SCRIPT_DIR/guard-db.sh"
cd "$WORKTREE"
pnpm -C tools/e2e exec tsx --tsconfig "$WORKTREE/api/tsconfig.json" "$SCRIPT_DIR/readback-world-maint05.ts" world

mkdir -p "$RUN_DIR/snapshots"
python3 - "$RUN_DIR/snapshots/${SNAPSHOT}.json" "$WORKING_DB" "$SNAPSHOT" "$WORKTREE" <<'PY'
import json, subprocess, sys
from datetime import datetime, timezone
path, source, snapshot, worktree = sys.argv[1:]
rev = subprocess.run(['git','-C',worktree,'rev-parse','HEAD'],capture_output=True,text=True,check=True).stdout.strip()
with open(path,'w',encoding='utf-8') as stream:
    json.dump({'snapshot':snapshot,'stage':'world','source_database':source,'git_rev':rev,
      'created_at_utc':datetime.now(timezone.utc).isoformat(),'world_readback':'system/world.json'},stream,ensure_ascii=False,indent=2)
    stream.write('\n')
PY
printf 'MAINT05 WORLD SNAPSHOT PASS database=%s source=%s api_port=3640 app_port=4813\n' "$SNAPSHOT" "$WORKING_DB"

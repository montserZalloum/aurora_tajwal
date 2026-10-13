#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
SOURCE='tajwal_qa_cemo_202607'
TARGET='tajwal_qa_cemo_202607_snap_smoke_e4_manual'
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
"$SCRIPT_DIR/guard-db.sh"

for port in "$CEMO_API_PORT" "$CEMO_APP_PORT"; do
  listener="$(lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null | sort -u || true)"
  [[ -z "$listener" ]] || { echo "E-4 smoke clone refused: port $port is still owned by $listener." >&2; exit 1; }
done
connections="$(psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${SOURCE}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "E-4 smoke clone refused: $connections source database connection(s) remain open." >&2; exit 1; }
existing="$(psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
[[ "$existing" == 0 ]] || { echo "$TARGET already exists; refusing to overwrite it." >&2; exit 1; }
QA_DB_CREATE_TARGET="$TARGET" QA_DB_CREATE_TEMPLATE="$SOURCE" PGDATABASE=postgres "$SCRIPT_DIR/guard-db.sh" --clone-from "$SOURCE"
PGDATABASE=postgres createdb --template="$SOURCE" "$TARGET"
python3 - "$RUN_DIR/snapshots/${TARGET}.json" "$SOURCE" "$TARGET" "$WORKTREE" <<'PY'
import json, subprocess, sys
from datetime import datetime, timezone
path, source, target, worktree = sys.argv[1:]
rev = subprocess.run(['git','-C',worktree,'rev-parse','HEAD'],capture_output=True,text=True,check=True).stdout.strip()
with open(path,'w',encoding='utf-8') as stream:
    json.dump({'snapshot':target,'stage':'disposable-e4-action-smoke','source_database':source,'git_rev':rev,'created_at_utc':datetime.now(timezone.utc).isoformat()},stream,ensure_ascii=False,indent=2)
    stream.write('\n')
PY
printf 'CEMO E-4 ACTION-SMOKE CLONE PASS database=%s source=%s\n' "$TARGET" "$SOURCE"

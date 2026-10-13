#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
SOURCE='tajwal_qa_tadamon_202607_snap_world'
TARGET='tajwal_qa_tadamon_202607_r2'
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
"$SCRIPT_DIR/guard-db.sh"

connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${SOURCE}' AND pid <> pg_backend_pid()" | tr -d '\r\n')"
[[ "$connections" == 0 ]] || { echo "r2 clone refused: $connections connection(s) remain on the immutable _snap_world source." >&2; exit 1; }
existing="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
[[ "$existing" == 0 ]] || { echo "$TARGET already exists; refusing to overwrite it." >&2; exit 1; }
QA_DB_CREATE_TARGET="$TARGET" QA_DB_CREATE_TEMPLATE="$SOURCE" PGDATABASE=postgres "$SCRIPT_DIR/guard-db.sh" --clone-from "$SOURCE"
PGDATABASE=postgres createdb --template="$SOURCE" "$TARGET"
"$SCRIPT_DIR/guard-db.sh"
database="$(psql -d "$TARGET" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_database()' | tr -d '\r\n')"
[[ "$database" == "$TARGET" ]] || { echo "r2 clone readback refused database=$database" >&2; exit 1; }
pnpm -C "$WORKTREE/tools/e2e" exec tsx "$SCRIPT_DIR/readback-stage-r2.ts" working
python3 - "$RUN_DIR/snapshots/${TARGET}.json" "$SOURCE" "$TARGET" "$WORKTREE" <<'PY'
import json, subprocess, sys
from datetime import datetime, timezone
path, source, target, worktree = sys.argv[1:]
rev = subprocess.run(['git','-C',worktree,'rev-parse','HEAD'],capture_output=True,text=True,check=True).stdout.strip()
with open(path,'w',encoding='utf-8') as stream:
    json.dump({'snapshot':target,'stage':'r2-working-clone','source_database':source,'git_rev':rev,'created_at_utc':datetime.now(timezone.utc).isoformat()},stream,ensure_ascii=False,indent=2)
    stream.write('\n')
PY
printf 'TADAMON R2 CLONE PASS database=%s source=%s\n' "$TARGET" "$SOURCE"

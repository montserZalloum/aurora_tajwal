#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
SOURCE='tajwal_qa_cemo05_202605_snap_world'
TARGET='tajwal_qa_cemo05_202605_snap_smoke_actions'
. "$SCRIPT_DIR/qa-env-d2.sh" "$TARGET"
bash "$SCRIPT_DIR/guard-db-d2.sh"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
[[ -z "$(port_pids "$CEMO05_API_PORT")" && -z "$(port_pids "$CEMO05_APP_PORT")" ]] || { echo 'CEMO05 A-17 smoke clone refused: dedicated API/app ports are occupied.' >&2; exit 1; }
python3 - "$SOURCE" "$TARGET" "$WORKTREE" <<'PY'
import os,sys
from urllib.parse import urlsplit,unquote
source,target,worktree=sys.argv[1:]
if source!='tajwal_qa_cemo05_202605_snap_world' or target!='tajwal_qa_cemo05_202605_snap_smoke_actions':
    raise SystemExit('CEMO05 A-17 smoke clone guard FAILED: source/target are not the exact lane databases')
if os.environ.get('QA_EXPECTED_DB')!=target or os.environ.get('TAJWAL_E2E_EXPECTED_DB')!=target:
    raise SystemExit('CEMO05 A-17 smoke clone guard FAILED: QA environment does not target the disposable clone')
for name,value in os.environ.items():
    if name=='DATABASE_URL' or name.endswith('_DATABASE_URL'):
        if value.startswith(('postgres://','postgresql://')) and unquote(urlsplit(value).path.lstrip('/').split('/',1)[0])!=target:
            raise SystemExit(f'CEMO05 A-17 smoke clone guard FAILED: {name} points away from the clone')
PY
source_connections="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${SOURCE}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
[[ "$source_connections" == 0 ]] || { echo "CEMO05 A-17 smoke clone refused: $source_connections source connections remain." >&2; exit 1; }
existing="$(PGDATABASE=postgres psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
[[ "$existing" == 0 ]] || { echo "$TARGET already exists; refusing to use or overwrite a database not created by this stage." >&2; exit 1; }
PGDATABASE=postgres createdb --template="$SOURCE" "$TARGET"
readback="$(psql -d "$TARGET" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT json_build_object('database',current_database(),'persons',(SELECT count(*) FROM person WHERE archived_at IS NULL),'contracts',(SELECT count(*) FROM employment_contract),'siteCount',(SELECT count(*) FROM site WHERE name_ar='سمنترا — الأقسام الأخرى'),'deviceEvents',(SELECT count(*) FROM punch_event))::text")"
[[ "$readback" == *"$TARGET"* && "$readback" == *'"persons" : 10'* && "$readback" == *'"contracts" : 12'* && "$readback" == *'"siteCount" : 1'* ]] || { echo "CEMO05 A-17 smoke clone readback failed: $readback" >&2; exit 1; }
mkdir -p "$RUN_DIR/data"
python3 - "$RUN_DIR/data/stage2-cemo05-a17-smoke-clone.json" "$SOURCE" "$TARGET" "$readback" <<'PY'
import json,sys
path,source,target,readback=sys.argv[1:]
with open(path,'x',encoding='utf-8') as f:
    json.dump({'stage':'stage2-a17-action-smoke','source_database':source,'target_database':target,'readback':json.loads(readback)},f,ensure_ascii=False,indent=2)
    f.write('\n')
PY
printf 'CEMO05 A-17 smoke clone PASS database=%s source=%s\n%s\n' "$TARGET" "$SOURCE" "$readback"

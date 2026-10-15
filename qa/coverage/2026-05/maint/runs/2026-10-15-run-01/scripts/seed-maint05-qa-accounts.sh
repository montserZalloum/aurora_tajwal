#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET='tajwal_qa_maint05_202605'

. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
bash "$SCRIPT_DIR/guard-db.sh"
[[ -r "$RUN_DIR/qa-org.json" ]] || { echo 'MAINT05 G-29 refused: run-scoped qa-org.json is missing.' >&2; exit 1; }
python3 - "$RUN_DIR/qa-org.json" <<'PY'
import json, sys
with open(sys.argv[1], encoding='utf-8') as stream:
    org = json.load(stream)
required = {'legalEntityId', 'clientId', 'siteId', 'departmentId'}
if not required.issubset(org) or org.get('prefix') != 'QA-MAINT05' or org.get('compositePersonas') != ['department_head']:
    raise SystemExit('MAINT05 G-29 refused: qa-org.json does not describe the expected persisted Maint hierarchy/personas.')
PY

export QA_EXPECTED_DB="$TARGET"
export QA_SEED_PASSWORD="${SEED_DEFAULT_PASSWORD:?MAINT05 G-29 requires SEED_DEFAULT_PASSWORD from the copied worktree .env}"
cd "$WORKTREE"
pnpm -C api db:seed:qa "$RUN_DIR/qa-org.json"
unset QA_SEED_PASSWORD
printf 'MAINT05 G-29 QA account seed PASS database=%s prefix=QA-MAINT05 personas=HR,PAYROLL,SUPERVISOR,CLIENT,DEPARTMENT-HEAD\n' "$TARGET"

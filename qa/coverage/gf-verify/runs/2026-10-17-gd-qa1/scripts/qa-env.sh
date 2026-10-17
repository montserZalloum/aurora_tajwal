#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET_DB="${1:-}"
case "$TARGET_DB" in
  tajwal_qa_gdv1_gold05_202605|tajwal_qa_gdv1_gold05_202605_after_g91|tajwal_qa_gdv1_gold05_202605_retest|tajwal_qa_gdv1_gold05_202605_retest_after_g91|tajwal_qa_gdv1_gold05_202605_g82|tajwal_qa_gdv1_gold05_202605_g82b|tajwal_qa_gdv1_gold05_202605_g82c|tajwal_qa_gdv1_gold05_202605_g82d|tajwal_qa_gdv1_gold05_202605_g82e|tajwal_qa_gdv1_gold05_202605_g82f|tajwal_qa_gdv1_gold05_202605_g82g|tajwal_qa_gdv1_gold05_202605_g82h|tajwal_qa_gdv1_gold05_202605_g82i|tajwal_qa_gdv1_gold05_202605_g82j|tajwal_qa_gdv1_gold05_202605_g82j_after_g82_frozen|tajwal_qa_gdv1_phos_g92_control|tajwal_qa_gdv1_phos_g92_control_after_g92|tajwal_qa_gdv1_phos_g92_same|tajwal_qa_gdv1_phos_g92_same_after_g92|tajwal_qa_gdv1_phos_g92_same_retest|tajwal_qa_gdv1_phos_g92_same_retest_after_g92|tajwal_qa_gdv1_phos_g92_rate|tajwal_qa_gdv1_phos_g92_rate_after_g92|tajwal_qa_gdv1_phos_g92_mid|tajwal_qa_gdv1_phos_g92_mid_after_g92|tajwal_qa_gdv1_phos_g92_control_world|tajwal_qa_gdv1_phos_g92_control_world_after_g92|tajwal_qa_gdv1_phos_g92_same_world|tajwal_qa_gdv1_phos_g92_same_world_after_g92|tajwal_qa_gdv1_phos_g92_mid_world|tajwal_qa_gdv1_phos_g92_mid_world_after_g92|tajwal_qa_gdv1_phos_g92_rate_world|tajwal_qa_gdv1_phos_g92_rate_world_after_g92|tajwal_qa_gdv1_maint05_202605|tajwal_qa_gdv1_maint05_202605_after_g82|tajwal_qa_gdv1_maint05_202605_after_g82_frozen) ;;
  *) echo 'gd QA lane 1 refused: database is not allowlisted.' >&2; return 1 2>/dev/null || exit 1 ;;
esac

[[ -r "$WORKTREE/.env" ]] || { echo 'gd QA lane 1 refused: worktree .env is missing.' >&2; return 1 2>/dev/null || exit 1; }
set -a
. "$WORKTREE/.env"
set +a
[[ -n "${SEED_DEFAULT_PASSWORD:-}" ]] || { echo 'gd QA lane 1 refused: seed login password is missing.' >&2; return 1 2>/dev/null || exit 1; }
export GDV1_EXPECTED_DB="$TARGET_DB"

eval "$(python3 - <<'PY'
import os, shlex
from urllib.parse import urlsplit, urlunsplit
expected = os.environ['GDV1_EXPECTED_DB']
found = False
for name, value in os.environ.items():
    if name == 'DATABASE_URL' or name.endswith('_DATABASE_URL'):
        if not value.startswith(('postgres://', 'postgresql://')):
            continue
        parts = urlsplit(value)
        print(f'export {name}=' + shlex.quote(urlunsplit((parts.scheme, parts.netloc, '/' + expected, parts.query, parts.fragment))))
        if name == 'DATABASE_URL': found = True
if not found:
    raise SystemExit('DATABASE_URL is missing from the copied .env')
PY
)"
unset PGSERVICE PGHOSTADDR PGSERVICEFILE || true
eval "$(python3 - <<'PY'
import os, shlex
from urllib.parse import urlsplit, unquote, parse_qs
p = urlsplit(os.environ['DATABASE_URL'])
values = {'PGHOST': p.hostname or '', 'PGPORT': str(p.port or 5432), 'PGUSER': unquote(p.username or ''), 'PGPASSWORD': unquote(p.password or '')}
sslmode = parse_qs(p.query).get('sslmode')
if sslmode: values['PGSSLMODE'] = sslmode[0]
for key, value in values.items(): print('export ' + key + '=' + shlex.quote(value))
PY
)"

export RUN_DIR WORKTREE TARGET_DB
export QA_EXPECTED_DB="$TARGET_DB" TAJWAL_E2E_EXPECTED_DB="$TARGET_DB"
export TAJWAL_E2E_API_PORT=3751 TAJWAL_E2E_APP_PORT=4951 TAJWAL_E2E_WORKTREE="$WORKTREE"
export QA1_API_PORT=3751 QA1_APP_PORT=4951 QA_API_PORT=3751 QA_APP_PORT=4951
export PGDATABASE="$TARGET_DB" POSTGRES_DB="$TARGET_DB"
export TZ=Asia/Amman TAJWAL_E2E_RUN_DIR="$RUN_DIR"
export GDV1_API_PID_FILE="$SCRIPT_DIR/api-3751.pid" GDV1_APP_PID_FILE="$SCRIPT_DIR/app-4951.pid"

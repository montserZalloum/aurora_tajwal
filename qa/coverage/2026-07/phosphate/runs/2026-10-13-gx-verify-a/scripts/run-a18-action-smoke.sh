#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
WORKTREE="$(cd -- "$SCRIPT_DIR/../../../../../../.." && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
DB="${1:-tajwal_qa_gx_a_smoke_a18_20261013a}"
LOGIN="${2:-QA-GX-A18-SMOKE}"
[[ "$LOGIN" =~ ^[A-Za-z0-9_-]+$ ]] || { echo 'A-18 smoke login must be a QA alias.' >&2; exit 1; }
. "$SCRIPT_DIR/qa-env.sh" "$DB"
"$SCRIPT_DIR/guard-db.sh" --api
"$SCRIPT_DIR/guard-db.sh" --app
FIXTURE="$(rtk proxy psql "$DATABASE_URL" -X -q -A -t -F '|' -v ON_ERROR_STOP=1 -c "BEGIN READ ONLY; SELECT count(DISTINCT ua.id), min(ua.login) FROM user_account ua JOIN external_user_link l ON l.user_account_id=ua.id WHERE ua.realm='external' AND ua.status='active' AND l.offboarded_at IS NULL AND EXISTS (SELECT 1 FROM data_scope ds WHERE ds.user_account_id=ua.id AND ds.scope_kind='client' AND ds.withdrawn_at IS NULL AND ds.valid_from<CURRENT_DATE AND (ds.valid_to IS NULL OR ds.valid_to>CURRENT_DATE)); ROLLBACK")"
FIXTURE_COUNT="${FIXTURE%%|*}"
FIXTURE_LOGIN="${FIXTURE#*|}"
[[ "$FIXTURE_COUNT" == 1 && -n "$FIXTURE_LOGIN" ]] || { echo 'A-18 smoke requires exactly one pre-existing active client representative with an earlier-starting scope.' >&2; exit 1; }
INVITED_SECRET_FILE="$(rtk proxy mktemp "${TMPDIR:-/tmp}/gxqa-a18-smoke.XXXXXX")"
trap 'rtk proxy rm -f "$INVITED_SECRET_FILE"' EXIT
rtk proxy chmod 600 "$INVITED_SECRET_FILE"
rtk proxy openssl rand -hex 32 > "$INVITED_SECRET_FILE"
unset TAJWAL_QA_INVITED_PASSWORD || true
export TAJWAL_QA_INVITED_PASSWORD_FILE="$INVITED_SECRET_FILE"
cd "$WORKTREE"
export TAJWAL_E2E_A18_LOGIN="$LOGIN"
rtk proxy pnpm -C tools/e2e actions:smoke -- --only a18-invite 2>&1 | rtk proxy tee "$RUN_DIR/logs/a18-invite-smoke.log"
export TAJWAL_E2E_A18_LOGIN="$FIXTURE_LOGIN"
rtk proxy pnpm -C tools/e2e actions:smoke -- --only a18-offboard 2>&1 | rtk proxy tee "$RUN_DIR/logs/a18-offboard-smoke.log"
export TAJWAL_E2E_A18_LOGIN="${LOGIN}-SAME-DAY"
rtk proxy pnpm -C tools/e2e actions:smoke -- --only a18-offboard-same-day 2>&1 | rtk proxy tee "$RUN_DIR/logs/a18-same-day-offboard-smoke.log"

#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
WORKTREE="$(cd -- "$SCRIPT_DIR/../../../../../../.." && pwd)"
ALIAS="${1:-E04}"
[[ "$ALIAS" =~ ^E[0-9]{2}$ ]] || { echo 'E-4 smoke alias must be an E## alias.' >&2; exit 1; }
. "$SCRIPT_DIR/qa-env.sh" "${2:-tajwal_qa_gx_a_smoke_e4}"

PERSON_KEY="$(rtk proxy psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "BEGIN READ ONLY; SELECT json_build_object('count',count(*),'jobNumber',min(master_job_number)) FROM person WHERE name_ar='موظف اختبار ${ALIAS}'; ROLLBACK" | rtk proxy ruby -rjson -e 'x=JSON.parse(STDIN.read); abort "Alias fixture is not unique" unless x.fetch("count")==1 && x["jobNumber"]; print x.fetch("jobNumber")')"
DEVICE_SERIAL="$(rtk proxy psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "BEGIN READ ONLY; SELECT device_serial FROM unresolved_badge_sighting WHERE raw_badge='PHO-${ALIAS}' AND status='open' ORDER BY device_serial LIMIT 1; ROLLBACK" | tail -n 1 | tr -d '\r')"
[[ -n "$DEVICE_SERIAL" ]] || { echo 'E-4 smoke fixture has no open badge sighting.' >&2; exit 1; }
export TAJWAL_E2E_E4_RAW_BADGE="PHO-${ALIAS}"
export TAJWAL_E2E_E4_PERSON_ALIAS="$ALIAS"
export TAJWAL_E2E_E4_DEVICE_SERIAL="$DEVICE_SERIAL"
export TAJWAL_E2E_E4_PERSON_SEARCH_KEY="$PERSON_KEY"
export TAJWAL_E2E_E4_PERSON_DISPLAY_KEY="$PERSON_KEY"
export TAJWAL_E2E_E4_VALID_FROM="2026-07-01"
cd "$WORKTREE"
rtk proxy pnpm -C tools/e2e actions:smoke -- --only e4-map-badge

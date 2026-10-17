#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
EXPECTED_DB="${1:-${QA_EXPECTED_DB:-}}"
[[ "$EXPECTED_DB" == tajwal_qa_gdv2_shut || "$EXPECTED_DB" == tajwal_qa_gdv2_shut_after_g94 || "$EXPECTED_DB" == tajwal_qa_gdv2_shut_g88 || "$EXPECTED_DB" == tajwal_qa_gdv2_shut_g88_r3 || "$EXPECTED_DB" == tajwal_qa_gdv2_g88_override_p12 || "$EXPECTED_DB" == tajwal_qa_gdv2_g88_june_followup || "$EXPECTED_DB" == tajwal_qa_gdv2_g88_june_t5 ]] || { echo 'QA2 refused: database is not allowlisted.' >&2; return 1 2>/dev/null || exit 1; }
[[ -r "$WORKTREE/.env" ]] || { echo 'QA2 refused: worktree .env missing.' >&2; return 1 2>/dev/null || exit 1; }
set -a
. "$WORKTREE/.env"
set +a
export RUN_DIR WORKTREE EXPECTED_DB
export DATABASE_URL="postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@localhost:${POSTGRES_PORT}/${EXPECTED_DB}"
export TEST_DATABASE_URL="$DATABASE_URL" QA_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_EXPECTED_DB="$EXPECTED_DB"
export PGDATABASE="$EXPECTED_DB" POSTGRES_DB="$EXPECTED_DB"
export QA_API_PORT=3752 QA_APP_PORT=4952 TAJWAL_E2E_API_PORT=3752 TAJWAL_E2E_APP_PORT=4952
export TAJWAL_E2E_WORKTREE="$WORKTREE" TAJWAL_E2E_RUN_DIR="$RUN_DIR" TZ=Asia/Amman
export GDV2_API_PID_FILE="$SCRIPT_DIR/api-3752.pid" GDV2_APP_PID_FILE="$SCRIPT_DIR/app-4952.pid"
unset PGSERVICE PGHOSTADDR PGSERVICEFILE PORT || true

#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
EXPECTED_DB="${1:-${QA_EXPECTED_DB:-}}"

case "$EXPECTED_DB" in
  tajwal_qa_gfvc_sick|tajwal_qa_gfvc_sickpay|tajwal_qa_gfvc_proration|tajwal_qa_gfvc_proration_full_year|tajwal_qa_gfvc_proration_april|tajwal_qa_gfvc_adv|tajwal_qa_gfvc_advpay|tajwal_qa_gfvc_advready|tajwal_qa_gfvc_code|tajwal_qa_gfvc_smoke|tajwal_qa_gfvc_sick_after_leave|tajwal_qa_gfvc_proration_after_policy|tajwal_qa_gfvc_proration_after_s1|tajwal_qa_gfvc_adv_after_allocation|tajwal_qa_gfvc_code_after_correction|tajwal_qa_gfvc_smoke_after_close) ;;
  *) echo 'gf QA lane C refused: database is not allowlisted.' >&2; return 1 2>/dev/null || exit 1 ;;
esac

[[ -r "$WORKTREE/.env" ]] || { echo 'gf QA lane C refused: worktree .env is missing.' >&2; return 1 2>/dev/null || exit 1; }
set -a
. "$WORKTREE/.env"
set +a
[[ -n "${SEED_DEFAULT_PASSWORD:-}" ]] || { echo 'gf QA lane C refused: SEED_DEFAULT_PASSWORD is missing.' >&2; return 1 2>/dev/null || exit 1; }

export RUN_DIR WORKTREE EXPECTED_DB
export DATABASE_URL="postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@localhost:${POSTGRES_PORT}/${EXPECTED_DB}"
export TEST_DATABASE_URL="$DATABASE_URL"
export QA_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_EXPECTED_DB="$EXPECTED_DB"
export PGDATABASE="$EXPECTED_DB" POSTGRES_DB="$EXPECTED_DB"
export QA_API_PORT=3743 QA_APP_PORT=4943
export TAJWAL_E2E_API_PORT=3743 TAJWAL_E2E_APP_PORT=4943 TAJWAL_E2E_WORKTREE="$WORKTREE"
export TAJWAL_E2E_RUN_DIR="$RUN_DIR"
export TZ=Asia/Amman
export GFVC_API_PID_FILE="$SCRIPT_DIR/api-3743.pid" GFVC_APP_PID_FILE="$SCRIPT_DIR/app-4943.pid"
unset PGSERVICE PGHOSTADDR PGSERVICEFILE PORT || true

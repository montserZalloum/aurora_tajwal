#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
EXPECTED_DB="${1:-${QA_EXPECTED_DB:-}}"
case "$EXPECTED_DB" in
  tajwal_qa_gdpa_gold05|tajwal_qa_gdpa_gold05_after_setup|tajwal_qa_gdpa_gold05_after_annual_late|tajwal_qa_gdpa_gold05_after_correction|tajwal_qa_gdpa_gold05_after_sick_r8_freeze|\
  tajwal_qa_gdpa_gold05_imp|tajwal_qa_gdpa_gold05_imp_after_setup|tajwal_qa_gdpa_gold05_imp_after_g93|tajwal_qa_gdpa_gold05_imp_after_sheets|tajwal_qa_gdpa_gold05_imp_after_audit|tajwal_qa_gdpa_gold05_imp_after_closed|tajwal_qa_gdpa_gold05_imp_after_controls)
    ;;
  *) echo 'GDP QA lane A refused: database is not allowlisted.' >&2; return 1 2>/dev/null || exit 1 ;;
esac

[[ -r "$WORKTREE/.env" ]] || { echo 'GDP QA lane A refused: worktree .env is missing.' >&2; return 1 2>/dev/null || exit 1; }
set -a
. "$WORKTREE/.env"
set +a

# Golden stage actors are stable QA aliases from the imported world. These defaults
# keep the run self-contained; explicit lane overrides still take precedence.
export GDP_ADMIN_LOGIN="${GDP_ADMIN_LOGIN:-U-152}"
export GDP_HR_PROPOSER_LOGIN="${GDP_HR_PROPOSER_LOGIN:-QA-GDPA-HR1}"
export GDP_HR_APPROVER_LOGIN="${GDP_HR_APPROVER_LOGIN:-QA-GOLD05-HR2}"
export GDP_NO_CORRECTION_LOGIN="${GDP_NO_CORRECTION_LOGIN:-U-140}"
export GDP_ATTENDANCE_LOGIN="${GDP_ATTENDANCE_LOGIN:-U-140}"
export GDP_PAYROLL_LOGIN="${GDP_PAYROLL_LOGIN:-QA-GDPA-PAYROLL}"
export GDP_CLOSE_APPROVER_LOGIN="${GDP_CLOSE_APPROVER_LOGIN:-U-140}"

export RUN_DIR WORKTREE EXPECTED_DB
export DATABASE_URL="postgres://tajwal:tajwal@localhost:5433/${EXPECTED_DB}"
export TEST_DATABASE_URL="$DATABASE_URL"
export POSTGRES_DB="$EXPECTED_DB"
export QA_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_EXPECTED_DB="$EXPECTED_DB"
export PGDATABASE="$EXPECTED_DB"
export QA_API_PORT=3761 QA_APP_PORT=4961
export TAJWAL_E2E_API_PORT=3761 TAJWAL_E2E_APP_PORT=4961 TAJWAL_E2E_WORKTREE="$WORKTREE"
export TAJWAL_E2E_RUN_DIR="$RUN_DIR" TZ=Asia/Amman
export GDPA_API_PID_FILE="$SCRIPT_DIR/api-3761.pid" GDPA_APP_PID_FILE="$SCRIPT_DIR/app-4961.pid"
unset PGSERVICE PGHOSTADDR PGSERVICEFILE || true

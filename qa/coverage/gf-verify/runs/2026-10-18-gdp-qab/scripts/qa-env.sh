#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET_DB="${1:-}"
case "$TARGET_DB" in
  tajwal_qa_gdpb_notyet|tajwal_qa_gdpb_transmitted|tajwal_qa_gdpb_proposed|tajwal_qa_gdpb_zerodelta|tajwal_qa_gdpb_transmitted_trace|tajwal_qa_gdpb_proposed_trace|tajwal_qa_gdpb_notyet_after_primary|tajwal_qa_gdpb_transmitted_after_g19|tajwal_qa_gdpb_proposed_after_recovery|tajwal_qa_gdpb_zerodelta_after_zero|tajwal_qa_gdpb_d1_notyet|tajwal_qa_gdpb_d1_transmitted|tajwal_qa_gdpb_d1_transmitted10|tajwal_qa_gdpb_d1_transmittedfull|tajwal_qa_gdpb_d1_notyet_after_case1|tajwal_qa_gdpb_d1_transmittedfull_after_g19) ;;
  *) echo 'G-82 QA lane B refused: database is not allowlisted.' >&2; return 1 2>/dev/null || exit 1 ;;
esac

unset PGSERVICE PGHOSTADDR PGSERVICEFILE || true
export DATABASE_URL="postgres://tajwal:tajwal@localhost:5433/${TARGET_DB}"
export APP_DATABASE_ROLE='tajwal_app' APP_DATABASE_PASSWORD='change-me'
export QAB_EXPECTED_DB="$TARGET_DB"
SEED_PASSWORD_FILE="$RUN_DIR/.qa-seed-password"
if [[ ! -s "$SEED_PASSWORD_FILE" ]]; then
  rtk proxy openssl rand -hex 24 > "$SEED_PASSWORD_FILE"
  rtk chmod 600 "$SEED_PASSWORD_FILE"
fi
export SEED_DEFAULT_PASSWORD="$(<"$SEED_PASSWORD_FILE")"
[[ -n "$SEED_DEFAULT_PASSWORD" ]] || { echo 'G-82 QA lane B refused: seed login password is missing.' >&2; return 1 2>/dev/null || exit 1; }
export RUN_DIR WORKTREE TARGET_DB
export QA_EXPECTED_DB="$TARGET_DB" TAJWAL_E2E_EXPECTED_DB="$TARGET_DB"
export TAJWAL_E2E_API_PORT=3762 TAJWAL_E2E_APP_PORT=4962 TAJWAL_E2E_WORKTREE="$WORKTREE"
export QA_API_PORT=3762 QA_APP_PORT=4962
export PGDATABASE="$TARGET_DB" POSTGRES_DB="$TARGET_DB"
export TZ=Asia/Amman TAJWAL_E2E_RUN_DIR="$RUN_DIR" QA_SEED_PASSWORD="$SEED_DEFAULT_PASSWORD"
export QAB_API_PID_FILE="$SCRIPT_DIR/api-3762.pid" QAB_APP_PID_FILE="$SCRIPT_DIR/app-4962.pid"

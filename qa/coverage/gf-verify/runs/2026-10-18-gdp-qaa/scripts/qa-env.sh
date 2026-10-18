#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
EXPECTED_DB="${1:-${QA_EXPECTED_DB:-}}"
case "$EXPECTED_DB" in
  tajwal_qa_gdpa_gold05|tajwal_qa_gdpa_gold05_after_setup|tajwal_qa_gdpa_gold05_after_annual_late|tajwal_qa_gdpa_gold05_after_correction|tajwal_qa_gdpa_gold05_after_sick_r8_freeze)
    ;;
  *) echo 'GDP QA lane A refused: database is not allowlisted.' >&2; return 1 2>/dev/null || exit 1 ;;
esac

[[ -r "$WORKTREE/.env" ]] || { echo 'GDP QA lane A refused: worktree .env is missing.' >&2; return 1 2>/dev/null || exit 1; }
set -a
. "$WORKTREE/.env"
set +a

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

#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
EXPECTED_DB="${1:-${QA_EXPECTED_DB:-}}"

case "$EXPECTED_DB" in
  tajwal_qa_gdv3_attfirst|tajwal_qa_gdv3_late|tajwal_qa_gdv3_t1_smoke|tajwal_qa_gdv3_attfirst_after_setup|tajwal_qa_gdv3_late_after_import|tajwal_qa_gdv3_late_after_rerun|tajwal_qa_gdv3_late_after_correction|tajwal_qa_gdv3_g93_r3|tajwal_qa_gdv3_g93_r3_after_case2)
    ;;
  *) echo 'gd QA lane 3 refused: database is not allowlisted.' >&2; return 1 2>/dev/null || exit 1 ;;
esac

[[ -r "$WORKTREE/.env" ]] || { echo 'gd QA lane 3 refused: worktree .env is missing.' >&2; return 1 2>/dev/null || exit 1; }
set -a
. "$WORKTREE/.env"
set +a

export RUN_DIR WORKTREE EXPECTED_DB
export DATABASE_URL="postgres://tajwal:tajwal@localhost:5433/${EXPECTED_DB}"
export TEST_DATABASE_URL="$DATABASE_URL"
export POSTGRES_DB="$EXPECTED_DB"
export QA_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_EXPECTED_DB="$EXPECTED_DB"
export PGDATABASE="$EXPECTED_DB"
export QA_API_PORT=3753 QA_APP_PORT=4953
export TAJWAL_E2E_API_PORT=3753 TAJWAL_E2E_APP_PORT=4953 TAJWAL_E2E_WORKTREE="$WORKTREE"
export TAJWAL_E2E_RUN_DIR="$RUN_DIR"
export TZ=Asia/Amman
export GDQA3_API_PID_FILE="$SCRIPT_DIR/api-3753.pid" GDQA3_APP_PID_FILE="$SCRIPT_DIR/app-4953.pid"
if [[ -r "$RUN_DIR/auth/seed-password" ]]; then
  SEED_DEFAULT_PASSWORD="$(<"$RUN_DIR/auth/seed-password")"
  export SEED_DEFAULT_PASSWORD
fi
unset PGSERVICE PGHOSTADDR PGSERVICEFILE || true

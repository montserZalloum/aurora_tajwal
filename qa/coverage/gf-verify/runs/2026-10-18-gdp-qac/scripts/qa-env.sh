#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
EXPECTED_DB="${1:-${QA_EXPECTED_DB:-tajwal_qa_gdpc_g88_june_carry}}"
case "$EXPECTED_DB" in
  tajwal_qa_gdpc_g88_june_carry|tajwal_qa_gdpc_g88_june_carry_after_baseline|tajwal_qa_gdpc_g88_june_carry_after_derived|tajwal_qa_gdpc_g88_june_carry_after_may|tajwal_qa_gdpc_g88_june_carry_after_june|tajwal_qa_gdpc_g88_june_carry_after_rerun|tajwal_qa_gdpc_g88_june_carry_after_settlement|tajwal_qa_gdpc_g88_june_carry_retry) ;;
  *) echo 'GDP-QAC refused: database is not explicitly allowlisted.' >&2; return 1 2>/dev/null || exit 1 ;;
esac

[[ -r "$WORKTREE/.env" ]] || { echo 'GDP-QAC refused: worktree .env is missing.' >&2; return 1 2>/dev/null || exit 1; }
set -a
. "$WORKTREE/.env"
set +a
[[ -n "${SEED_DEFAULT_PASSWORD:-}" ]] || { echo 'GDP-QAC refused: seed login password is missing.' >&2; return 1 2>/dev/null || exit 1; }
export SEED_DEFAULT_PASSWORD="${SEED_DEFAULT_PASSWORD}-GDPC-G88"
export QA_SEED_PASSWORD="$SEED_DEFAULT_PASSWORD"
export RUN_DIR WORKTREE EXPECTED_DB
export DATABASE_URL="postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@localhost:${POSTGRES_PORT}/${EXPECTED_DB}"
export TEST_DATABASE_URL="$DATABASE_URL" QA_EXPECTED_DB="$EXPECTED_DB" TAJWAL_E2E_EXPECTED_DB="$EXPECTED_DB"
export PGDATABASE="$EXPECTED_DB" POSTGRES_DB="$EXPECTED_DB"
export QA_API_PORT=3763 QA_APP_PORT=4963
export TAJWAL_E2E_API_PORT=3763 TAJWAL_E2E_APP_PORT=4963 TAJWAL_E2E_WORKTREE="$WORKTREE"
export TAJWAL_E2E_RUN_DIR="$RUN_DIR" TZ=Asia/Amman
export GDPQAC_API_PID_FILE="$SCRIPT_DIR/api-3763.pid" GDPQAC_APP_PID_FILE="$SCRIPT_DIR/app-4963.pid"
unset PGSERVICE PGHOSTADDR PGSERVICEFILE || true

#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET_DB='tajwal_qa_gdpb_notyet'
SOURCE_DB='tajwal_qa_gold05_202605_snap_computed_r2'
QA_ORG="$WORKTREE/qa/coverage/2026-05/golden/runs/2026-10-14-run-01/qa-org.json"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET_DB"
bash "$SCRIPT_DIR/guard-db.sh"

clone_state="$(rtk psql "$DATABASE_URL" -X -q -A -F '|' -t -v ON_ERROR_STOP=1 -c "SELECT max(version)::text, (SELECT count(*) FROM person), (SELECT count(*) FROM employment_contract), (SELECT count(*) FROM payroll_transmitted_difference) FROM schema_migration" | tr -d '\r\n')"
[[ "$clone_state" == '1282|14|14|0' || "$clone_state" == '1299|14|14|0' ]] || { echo 'Refusing to resume the partial clone: its migration, Golden May row counts, or payment differences changed.' >&2; exit 1; }
source_exists="$(rtk psql postgres://tajwal:tajwal@localhost:5433/postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SOURCE_DB}'" | tr -d '\r\n')"
[[ "$source_exists" == 1 ]] || { echo 'The Golden May source snapshot is missing.' >&2; exit 1; }
target_connections="$(rtk psql postgres://tajwal:tajwal@localhost:5433/postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${TARGET_DB}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
[[ "$target_connections" == 0 ]] || { echo 'The partial clone has active connections; refusing to migrate it.' >&2; exit 1; }
[[ -r "$QA_ORG" ]] || { echo 'The existing Golden May QA organization manifest is missing.' >&2; exit 1; }

migration_head="$(rtk psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
if [[ "$migration_head" == 1282 ]]; then
  DATABASE_URL="postgres://tajwal:tajwal@localhost:5433/${TARGET_DB}" rtk pnpm -C "$WORKTREE/api" db:migrate >"$RUN_DIR/logs/migrate-${TARGET_DB}.log" 2>&1
  migration_head="$(rtk psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
fi
[[ "$migration_head" == 1299 ]] || { echo "${TARGET_DB} reached migration ${migration_head}, expected 1299." >&2; exit 1; }
DATABASE_URL="postgres://tajwal:tajwal@localhost:5433/${TARGET_DB}" QA_EXPECTED_DB="$TARGET_DB" \
  TAJWAL_E2E_EXPECTED_DB="$TARGET_DB" PGDATABASE="$TARGET_DB" POSTGRES_DB="$TARGET_DB" \
  QA_SEED_PASSWORD="$SEED_DEFAULT_PASSWORD" rtk pnpm -C "$WORKTREE/api" db:seed:qa "$QA_ORG" >"$RUN_DIR/logs/seed-${TARGET_DB}.log" 2>&1
printf 'CLONE RESUME PASS database=%s source=%s migration=%s seeded=qa-org\n' "$TARGET_DB" "$SOURCE_DB" "$migration_head"

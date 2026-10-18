#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
POSTGRES_URL='postgres://tajwal:tajwal@localhost:5433/postgres'
SOURCE_DB='tajwal_qa_gold05_202605_snap_computed_r2'
QA_ORG="$WORKTREE/qa/coverage/2026-05/golden/runs/2026-10-14-run-01/qa-org.json"
REQUESTED="${1:-}"
TARGETS=(tajwal_qa_gdpb_notyet tajwal_qa_gdpb_transmitted tajwal_qa_gdpb_proposed tajwal_qa_gdpb_zerodelta)

if [[ -n "$REQUESTED" ]]; then
  found=0
  for candidate in "${TARGETS[@]}"; do [[ "$candidate" == "$REQUESTED" ]] && found=1; done
  [[ "$found" == 1 ]] || { echo 'Bootstrap refused: target is not an explicit lane B clone.' >&2; exit 1; }
fi
[[ -r "$QA_ORG" ]] || { echo 'Bootstrap refused: existing Golden May QA organization manifest is missing.' >&2; exit 1; }
mkdir -p "$RUN_DIR/logs" "$RUN_DIR/sql" "$RUN_DIR/snapshots"
rtk pnpm -C "$WORKTREE/packages/seed-data" build >"$RUN_DIR/logs/seed-data-build.log" 2>&1

for TARGET_DB in "${TARGETS[@]}"; do
  [[ -z "$REQUESTED" || "$REQUESTED" == "$TARGET_DB" ]] || continue
  existing="$(rtk psql "$POSTGRES_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET_DB}'" | tr -d '\r\n')"
  [[ "$existing" == 0 ]] || { echo "$TARGET_DB already exists; refusing to alter an existing QA database." >&2; exit 1; }
  source_exists="$(rtk psql "$POSTGRES_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SOURCE_DB}'" | tr -d '\r\n')"
  [[ "$source_exists" == 1 ]] || { echo "Required snapshot $SOURCE_DB is missing." >&2; exit 1; }
  source_connections="$(rtk psql "$POSTGRES_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${SOURCE_DB}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
  [[ "$source_connections" == 0 ]] || { echo "Snapshot $SOURCE_DB has active connections; no clone was created." >&2; exit 1; }

  rtk psql "$POSTGRES_URL" -X -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE ${TARGET_DB} TEMPLATE ${SOURCE_DB}"
  . "$SCRIPT_DIR/qa-env.sh" "$TARGET_DB"
  export DATABASE_URL="postgres://tajwal:tajwal@localhost:5433/${TARGET_DB}"
  export QA_EXPECTED_DB="$TARGET_DB" TAJWAL_E2E_EXPECTED_DB="$TARGET_DB" PGDATABASE="$TARGET_DB" POSTGRES_DB="$TARGET_DB"
  rtk bash "$SCRIPT_DIR/guard-db.sh"
  DATABASE_URL="postgres://tajwal:tajwal@localhost:5433/${TARGET_DB}" rtk pnpm -C "$WORKTREE/api" db:migrate >"$RUN_DIR/logs/migrate-${TARGET_DB}.log" 2>&1
  migration_head="$(rtk psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
  [[ "$migration_head" == 1299 ]] || { echo "${TARGET_DB} reached migration ${migration_head}, expected 1299." >&2; exit 1; }

  DATABASE_URL="postgres://tajwal:tajwal@localhost:5433/${TARGET_DB}" QA_EXPECTED_DB="$TARGET_DB" \
    TAJWAL_E2E_EXPECTED_DB="$TARGET_DB" PGDATABASE="$TARGET_DB" POSTGRES_DB="$TARGET_DB" \
    QA_SEED_PASSWORD="${SEED_DEFAULT_PASSWORD}" rtk pnpm -C "$WORKTREE/api" db:seed:qa "$QA_ORG" >"$RUN_DIR/logs/seed-${TARGET_DB}.log" 2>&1
  printf 'CLONE PASS database=%s source=%s migration=%s seeded=qa-org\n' "$TARGET_DB" "$SOURCE_DB" "$migration_head"
done

rtk pnpm -C "$WORKTREE/api" build >"$RUN_DIR/logs/api-build.log" 2>&1
rtk pnpm -C "$WORKTREE/app" build >"$RUN_DIR/logs/app-build.log" 2>&1
[[ -s "$WORKTREE/api/dist/src/main.js" ]] || { echo 'Built API entrypoint is missing.' >&2; exit 1; }
[[ -s "$WORKTREE/app/dist/index.html" ]] || { echo 'Built app entrypoint is missing.' >&2; exit 1; }
printf 'BUILD PASS api=dist/src/main.js app=app/dist/index.html\n'

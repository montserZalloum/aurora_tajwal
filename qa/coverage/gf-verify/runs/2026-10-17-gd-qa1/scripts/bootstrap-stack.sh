#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
POSTGRES_URL='postgres://tajwal:tajwal@localhost:5433/postgres'
ONLY_TARGET="${1:-}"
case "$ONLY_TARGET" in
  ''|tajwal_qa_gdv1_gold05_202605|tajwal_qa_gdv1_gold05_202605_retest|tajwal_qa_gdv1_gold05_202605_g82|tajwal_qa_gdv1_gold05_202605_g82b|tajwal_qa_gdv1_gold05_202605_g82c|tajwal_qa_gdv1_gold05_202605_g82d|tajwal_qa_gdv1_gold05_202605_g82e|tajwal_qa_gdv1_gold05_202605_g82f|tajwal_qa_gdv1_gold05_202605_g82g|tajwal_qa_gdv1_gold05_202605_g82h|tajwal_qa_gdv1_gold05_202605_g82i|tajwal_qa_gdv1_gold05_202605_g82j|tajwal_qa_gdv1_phos_g92_control|tajwal_qa_gdv1_phos_g92_same|tajwal_qa_gdv1_phos_g92_same_retest|tajwal_qa_gdv1_phos_g92_rate|tajwal_qa_gdv1_phos_g92_mid|tajwal_qa_gdv1_phos_g92_control_world|tajwal_qa_gdv1_phos_g92_same_world|tajwal_qa_gdv1_phos_g92_mid_world|tajwal_qa_gdv1_phos_g92_rate_world|tajwal_qa_gdv1_maint05_202605) ;;
  *) echo 'Bootstrap refused: requested target is not an explicit lane 1 clone.' >&2; exit 1 ;;
esac

mkdir -p "$RUN_DIR/logs" "$RUN_DIR/sql" "$RUN_DIR/snapshots"

while IFS='|' read -r TARGET_DB SOURCE_DB; do
  [[ -n "$TARGET_DB" ]] || continue
  [[ -z "$ONLY_TARGET" || "$ONLY_TARGET" == "$TARGET_DB" ]] || continue
  case "$TARGET_DB" in
    tajwal_qa_gdv1_gold05_202605|tajwal_qa_gdv1_gold05_202605_retest|tajwal_qa_gdv1_gold05_202605_g82|tajwal_qa_gdv1_gold05_202605_g82b|tajwal_qa_gdv1_gold05_202605_g82c|tajwal_qa_gdv1_gold05_202605_g82d|tajwal_qa_gdv1_gold05_202605_g82e|tajwal_qa_gdv1_gold05_202605_g82f|tajwal_qa_gdv1_gold05_202605_g82g|tajwal_qa_gdv1_gold05_202605_g82h|tajwal_qa_gdv1_gold05_202605_g82i|tajwal_qa_gdv1_gold05_202605_g82j|tajwal_qa_gdv1_phos_g92_control|tajwal_qa_gdv1_phos_g92_same|tajwal_qa_gdv1_phos_g92_same_retest|tajwal_qa_gdv1_phos_g92_rate|tajwal_qa_gdv1_phos_g92_mid|tajwal_qa_gdv1_phos_g92_control_world|tajwal_qa_gdv1_phos_g92_same_world|tajwal_qa_gdv1_phos_g92_mid_world|tajwal_qa_gdv1_phos_g92_rate_world|tajwal_qa_gdv1_maint05_202605) ;;
    *) echo 'Bootstrap refused: target database is not an explicit lane 1 clone.' >&2; exit 1 ;;
  esac
  case "$SOURCE_DB" in
    tajwal_qa_gold05_202605_snap_computed_r2|tajwal_qa_phosphate_snap_attendance_imported|tajwal_qa_phosphate_snap_payroll_rerun_final|tajwal_qa_maint05_202605_snap_world2) ;;
    *) echo 'Bootstrap refused: source snapshot is not in the explicit allowlist.' >&2; exit 1 ;;
  esac

  existing="$(rtk psql "$POSTGRES_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET_DB}'" | tr -d '\r\n')"
  [[ "$existing" == 0 ]] || { echo "$TARGET_DB already exists; refusing to alter an existing QA database." >&2; exit 1; }
  source_exists="$(rtk psql "$POSTGRES_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${SOURCE_DB}'" | tr -d '\r\n')"
  [[ "$source_exists" == 1 ]] || { echo "Required snapshot $SOURCE_DB is missing." >&2; exit 1; }
  source_connections="$(rtk psql "$POSTGRES_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${SOURCE_DB}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
  [[ "$source_connections" == 0 ]] || { echo "Snapshot $SOURCE_DB has active connections; no clone was created." >&2; exit 1; }

  rtk psql "$POSTGRES_URL" -X -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE ${TARGET_DB} TEMPLATE ${SOURCE_DB}"
  export DATABASE_URL="postgres://tajwal:tajwal@localhost:5433/${TARGET_DB}"
  export QA_EXPECTED_DB="$TARGET_DB" TAJWAL_E2E_EXPECTED_DB="$TARGET_DB"
  export PGDATABASE="$TARGET_DB" POSTGRES_DB="$TARGET_DB"
  rtk bash "$SCRIPT_DIR/guard-db.sh"
  DATABASE_URL="postgres://tajwal:tajwal@localhost:5433/${TARGET_DB}" rtk pnpm -C "$WORKTREE/api" db:migrate >"$RUN_DIR/logs/migrate-${TARGET_DB}.log" 2>&1
  migration_head="$(rtk psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
  [[ "$migration_head" == 1295 ]] || { echo "${TARGET_DB} reached migration ${migration_head}, expected 1295." >&2; exit 1; }
  printf 'CLONE PASS database=%s source=%s migration=%s\n' "$TARGET_DB" "$SOURCE_DB" "$migration_head"
done <<'DBS'
tajwal_qa_gdv1_gold05_202605|tajwal_qa_gold05_202605_snap_computed_r2
tajwal_qa_gdv1_gold05_202605_retest|tajwal_qa_gold05_202605_snap_computed_r2
tajwal_qa_gdv1_gold05_202605_g82|tajwal_qa_gold05_202605_snap_computed_r2
tajwal_qa_gdv1_gold05_202605_g82b|tajwal_qa_gold05_202605_snap_computed_r2
tajwal_qa_gdv1_gold05_202605_g82c|tajwal_qa_gold05_202605_snap_computed_r2
tajwal_qa_gdv1_gold05_202605_g82d|tajwal_qa_gold05_202605_snap_computed_r2
tajwal_qa_gdv1_gold05_202605_g82e|tajwal_qa_gold05_202605_snap_computed_r2
tajwal_qa_gdv1_gold05_202605_g82f|tajwal_qa_gold05_202605_snap_computed_r2
tajwal_qa_gdv1_gold05_202605_g82g|tajwal_qa_gold05_202605_snap_computed_r2
tajwal_qa_gdv1_gold05_202605_g82h|tajwal_qa_gold05_202605_snap_computed_r2
tajwal_qa_gdv1_gold05_202605_g82i|tajwal_qa_gold05_202605_snap_computed_r2
tajwal_qa_gdv1_gold05_202605_g82j|tajwal_qa_gold05_202605_snap_computed_r2
tajwal_qa_gdv1_phos_g92_control|tajwal_qa_phosphate_snap_attendance_imported
tajwal_qa_gdv1_phos_g92_same|tajwal_qa_phosphate_snap_attendance_imported
tajwal_qa_gdv1_phos_g92_same_retest|tajwal_qa_phosphate_snap_attendance_imported
tajwal_qa_gdv1_phos_g92_rate|tajwal_qa_phosphate_snap_attendance_imported
tajwal_qa_gdv1_phos_g92_mid|tajwal_qa_phosphate_snap_attendance_imported
tajwal_qa_gdv1_phos_g92_control_world|tajwal_qa_phosphate_snap_payroll_rerun_final
tajwal_qa_gdv1_phos_g92_same_world|tajwal_qa_phosphate_snap_payroll_rerun_final
tajwal_qa_gdv1_phos_g92_mid_world|tajwal_qa_phosphate_snap_payroll_rerun_final
tajwal_qa_gdv1_phos_g92_rate_world|tajwal_qa_phosphate_snap_payroll_rerun_final
tajwal_qa_gdv1_maint05_202605|tajwal_qa_maint05_202605_snap_world2
DBS

rtk pnpm -C "$WORKTREE/api" build >"$RUN_DIR/logs/api-build.log" 2>&1
if [[ ! -s "$WORKTREE/app/dist/index.html" ]]; then
  rtk pnpm -C "$WORKTREE/app" build >"$RUN_DIR/logs/app-build.log" 2>&1
fi
[[ -s "$WORKTREE/app/dist/index.html" ]] || { echo 'Built app entrypoint is missing.' >&2; exit 1; }
printf 'BUILD PASS api=dist/src/main.js app=app/dist/index.html\n'

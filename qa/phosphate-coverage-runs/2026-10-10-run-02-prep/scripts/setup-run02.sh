#!/usr/bin/env bash
set -euo pipefail
umask 077
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(cd -- "$SCRIPT_DIR/../../../.." && pwd)"
TARGET="${1:-}"
case "$TARGET" in
  tajwal_qa_phos_run02) SNAPSHOT_DB=tajwal_qa_phos_run02_setup ;;
  tajwal_qa_phos_run02_proof) SNAPSHOT_DB=tajwal_qa_phos_run02_proof_setup ;;
  *) echo 'Usage: setup-run02.sh tajwal_qa_phos_run02|tajwal_qa_phos_run02_proof' >&2; exit 2 ;;
esac
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
if [[ -z "$INVITED_USER_PASSWORD" ]]; then
  INVITED_USER_PASSWORD="$(openssl rand -hex 32)"
  export INVITED_USER_PASSWORD
fi
mkdir -p "$RUN_DIR/logs" "$RUN_DIR/data" "$RUN_DIR/snapshots"
[[ -s "$RUN_DIR/data/cohort-inputs.json" ]] || { echo 'Run-02 sanitized cohort input is missing.' >&2; exit 1; }

port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ -n "$(port_pids 3560)" || -n "$(port_pids 4733)" ]]; then
  echo 'Run-02 setup refused: API port 3560 or app port 4733 is already in use.' >&2
  exit 1
fi
stack_started=0
db_created=0
snapshot_created=0
drop_if_present() {
  local disposable="$1"
  (
    . "$SCRIPT_DIR/qa-env.sh" "$disposable"
    local exists
    exists="$(PGDATABASE=postgres rtk proxy psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname='$disposable')")"
    [[ "$exists" == t ]] || exit 0
    PGDATABASE=postgres QA_DB_DROP_TARGET="$disposable" "$SCRIPT_DIR/guard-db.sh" --drop
    PGDATABASE=postgres rtk proxy dropdb "$disposable"
  )
}
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  if (( stack_started )); then "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || status=1; fi
  if [[ "$TARGET" == tajwal_qa_phos_run02_proof ]]; then
    drop_if_present tajwal_qa_phos_run02_proof_setup || status=1
    drop_if_present tajwal_qa_phos_run02_proof || status=1
  elif (( status != 0 && db_created && ! snapshot_created )); then
    drop_if_present "$TARGET" || status=1
  fi
  rtk proxy rm -rf "$RUN_DIR/auth" || true
  exit "$status"
}
trap cleanup EXIT INT TERM

# The guard also proves that the target is absent before CREATE DATABASE runs.
QA_DB_CREATE_TARGET="$TARGET" QA_DB_CREATE_TEMPLATE=template0 PGDATABASE=postgres "$SCRIPT_DIR/guard-db.sh" --create-from-template0
PGDATABASE=postgres rtk proxy createdb --template=template0 "$TARGET"
db_created=1
"$SCRIPT_DIR/guard-db.sh"

# Migration and every seed loader run with DATABASE_URL set to exactly TARGET.
"$SCRIPT_DIR/guard-db.sh"
DATABASE_URL="$DATABASE_URL" rtk proxy pnpm -C api db:migrate >"$RUN_DIR/logs/migrate-${TARGET}.log" 2>&1
migration_head="$(rtk proxy psql -d "$TARGET" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration')"
migration_head="$(printf '%s' "$migration_head" | tr -d '\r\n')"
[[ "$migration_head" == 1191 ]] || { echo "Run-02 migration head is $migration_head; expected 1191." >&2; exit 1; }
printf 'MIGRATE PASS database=%s migration=%s\n' "$TARGET" "$migration_head"

"$SCRIPT_DIR/guard-db.sh"
DATABASE_URL="$DATABASE_URL" rtk proxy pnpm -C tools/e2e exec tsx --tsconfig "$WORKTREE/api/tsconfig.json" "$SCRIPT_DIR/seed-p0.ts" >"$RUN_DIR/logs/p0-seed-${TARGET}.log" 2>&1
"$SCRIPT_DIR/guard-db.sh"
DATABASE_URL="$DATABASE_URL" rtk proxy pnpm -C tools/e2e exec tsx "$SCRIPT_DIR/readback-p0.ts"

"$SCRIPT_DIR/guard-db.sh"
DATABASE_URL="$DATABASE_URL" rtk proxy pnpm -C tools/e2e exec tsx --tsconfig "$WORKTREE/api/tsconfig.json" "$WORKTREE/tools/e2e/fixtures/seed-run02-references.ts" >"$RUN_DIR/logs/reference-seed-${TARGET}.log" 2>&1
"$SCRIPT_DIR/guard-db.sh"
DATABASE_URL="$DATABASE_URL" rtk proxy pnpm -C tools/e2e exec tsx --tsconfig "$WORKTREE/api/tsconfig.json" "$WORKTREE/tools/e2e/fixtures/seed-run02-references.ts" >>"$RUN_DIR/logs/reference-seed-${TARGET}.log" 2>&1
rtk proxy cat "$RUN_DIR/logs/reference-seed-${TARGET}.log"

# Run-01 baseline is opened only in a READ ONLY transaction for table-count comparison.
"$SCRIPT_DIR/guard-db.sh"
rtk proxy pnpm -C tools/e2e exec tsx "$SCRIPT_DIR/read-run01-counts.ts"

# Browser storage state is database-specific; force fresh staff-password login per target.
rtk proxy rm -rf "$RUN_DIR/auth"
"$SCRIPT_DIR/start-stack.sh" "$TARGET"
stack_started=1
"$SCRIPT_DIR/guard-db.sh" --api --app
DATABASE_URL="$DATABASE_URL" rtk proxy pnpm -C tools/e2e exec tsx "$SCRIPT_DIR/setup-world.ts" >"$RUN_DIR/logs/world-${TARGET}.log" 2>&1
rtk proxy cat "$RUN_DIR/logs/world-${TARGET}.log"
"$SCRIPT_DIR/stop-stack.sh" "$TARGET"
stack_started=0

readback_source="$RUN_DIR/data/readback-${TARGET}.json"
DATABASE_URL="$DATABASE_URL" rtk proxy pnpm -C tools/e2e exec tsx "$SCRIPT_DIR/readback-snapshot.ts" "$readback_source"

readback_snapshot="$RUN_DIR/data/readback-${SNAPSHOT_DB}.json"
snapshot_exists="$(PGDATABASE=postgres rtk proxy psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname='$SNAPSHOT_DB')")"
if [[ "$TARGET" == tajwal_qa_phos_run02 && "$snapshot_exists" == t ]]; then
  (
    . "$SCRIPT_DIR/qa-env.sh" "$SNAPSHOT_DB"
    "$SCRIPT_DIR/guard-db.sh"
    DATABASE_URL="$DATABASE_URL" rtk proxy pnpm -C tools/e2e exec tsx "$SCRIPT_DIR/readback-snapshot.ts" "$readback_snapshot"
  )
  rtk proxy pnpm -C tools/e2e exec tsx "$SCRIPT_DIR/compare-readbacks.ts" "$readback_source" "$readback_snapshot"
  snapshot_created=1
  printf 'EXISTING SNAPSHOT VERIFIED database=%s; retained without overwrite.\n' "$SNAPSHOT_DB"
  if [[ ! -s "$RUN_DIR/snapshots/${SNAPSHOT_DB}.json" ]]; then
    rtk proxy pnpm -C tools/e2e exec tsx "$SCRIPT_DIR/write-snapshot-manifest.ts" "$TARGET" "$SNAPSHOT_DB"
  fi
else
  (
    . "$SCRIPT_DIR/qa-env.sh" "$SNAPSHOT_DB"
    QA_DB_CREATE_TARGET="$SNAPSHOT_DB" QA_DB_CREATE_TEMPLATE="$TARGET" PGDATABASE=postgres "$SCRIPT_DIR/guard-db.sh" --clone-from "$TARGET"
    PGDATABASE=postgres rtk proxy createdb --template="$TARGET" "$SNAPSHOT_DB"
  )
  snapshot_created=1
  (
    . "$SCRIPT_DIR/qa-env.sh" "$SNAPSHOT_DB"
    "$SCRIPT_DIR/guard-db.sh"
    DATABASE_URL="$DATABASE_URL" rtk proxy pnpm -C tools/e2e exec tsx "$SCRIPT_DIR/readback-snapshot.ts" "$readback_snapshot"
  )
  rtk proxy pnpm -C tools/e2e exec tsx "$SCRIPT_DIR/compare-readbacks.ts" "$readback_source" "$readback_snapshot"
  rtk proxy pnpm -C tools/e2e exec tsx "$SCRIPT_DIR/write-snapshot-manifest.ts" "$TARGET" "$SNAPSHOT_DB"
fi
rtk proxy pnpm -C tools/e2e exec tsx "$SCRIPT_DIR/compare-readbacks.ts" "$readback_source" "$readback_snapshot"
cp "$readback_snapshot" "$RUN_DIR/snapshots/${SNAPSHOT_DB}.readback.json"

if [[ "$TARGET" == tajwal_qa_phos_run02_proof ]]; then
  main_readback="$RUN_DIR/data/readback-tajwal_qa_phos_run02_setup.json"
  [[ -s "$main_readback" ]] || { echo 'From-scratch proof requires the retained main snapshot readback.' >&2; exit 1; }
  rtk proxy pnpm -C tools/e2e exec tsx "$SCRIPT_DIR/compare-readbacks.ts" \
    "$main_readback" "$readback_snapshot"

  "$SCRIPT_DIR/start-stack.sh" "$TARGET"
  stack_started=1
  "$SCRIPT_DIR/guard-db.sh" --api --app
  rtk proxy pnpm -C tools/e2e actions:smoke -- --only a6-negative-category \
    >"$RUN_DIR/logs/action-smoke-a6-negative-category-${TARGET}.log" 2>&1
  "$SCRIPT_DIR/guard-db.sh" --api --app
  rtk proxy pnpm -C tools/e2e actions:smoke -- --only a7-create-scheduled-type \
    >"$RUN_DIR/logs/action-smoke-a7-create-scheduled-type-${TARGET}.log" 2>&1
  "$SCRIPT_DIR/guard-db.sh" --api --app
  rtk proxy pnpm -C tools/e2e actions:smoke -- --only e2-hire-date \
    >"$RUN_DIR/logs/action-smoke-e2-hire-date-${TARGET}.log" 2>&1
  rtk proxy cat "$RUN_DIR/logs/action-smoke-a6-negative-category-${TARGET}.log"
  rtk proxy cat "$RUN_DIR/logs/action-smoke-a7-create-scheduled-type-${TARGET}.log"
  rtk proxy cat "$RUN_DIR/logs/action-smoke-e2-hire-date-${TARGET}.log"
  "$SCRIPT_DIR/stop-stack.sh" "$TARGET"
  stack_started=0
  rtk proxy rm -rf "$RUN_DIR/auth"

  for disposable in tajwal_qa_phos_run02_proof tajwal_qa_phos_run02_proof_setup; do
    (
      . "$SCRIPT_DIR/qa-env.sh" "$disposable"
      PGDATABASE=postgres QA_DB_DROP_TARGET="$disposable" "$SCRIPT_DIR/guard-db.sh" --drop
      PGDATABASE=postgres rtk proxy dropdb "$disposable"
    )
  done
  # readonlyQuery writes every internal SELECT to sql/. The durable checkpoint JSON
  # readbacks above are the lane evidence; discard this high-volume query trace.
  rtk proxy find "$RUN_DIR/sql" -maxdepth 1 -type f -name '*.txt' -delete
  printf 'FROM-SCRATCH PROOF PASS: readbacks matched; proof databases dropped, JSON evidence retained.\n'
fi

if [[ "$TARGET" == tajwal_qa_phos_run02 ]]; then
  rtk proxy bash "$SCRIPT_DIR/setup-run02.sh" tajwal_qa_phos_run02_proof
  rtk proxy bash "$SCRIPT_DIR/dry-p2.sh"
fi
printf 'SETUP PASS database=%s snapshot=%s\n' "$TARGET" "$SNAPSHOT_DB"

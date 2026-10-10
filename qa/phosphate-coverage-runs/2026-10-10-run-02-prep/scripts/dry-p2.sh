#!/usr/bin/env bash
set -euo pipefail
umask 077
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
SOURCE_DB=tajwal_qa_phos_run02_setup
TARGET=tajwal_qa_phos_run02_dry
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
mkdir -p "$RUN_DIR/logs" "$RUN_DIR/data"

port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ -n "$(port_pids 3560)" || -n "$(port_pids 4733)" ]]; then
  echo 'Dry P-2 refused: API port 3560 or app port 4733 is already in use.' >&2
  exit 1
fi

db_created=0
stack_started=0
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  set +e
  if (( stack_started )); then
    "$SCRIPT_DIR/stop-stack.sh" "$TARGET"
    [[ $? == 0 ]] || status=1
    stack_started=0
  fi
  if (( db_created )); then
    PGDATABASE=postgres QA_DB_DROP_TARGET="$TARGET" "$SCRIPT_DIR/guard-db.sh" --drop
    if [[ $? == 0 ]]; then
      PGDATABASE=postgres rtk proxy dropdb "$TARGET"
      local drop_status=$?
      if (( drop_status == 0 )); then
        printf 'Dropped disposable database %s.\n' "$TARGET"
      else
        status=1
      fi
    else
      status=1
    fi
  fi
  if [[ -s "$RUN_DIR/data/dry-p2-readiness.json" ]]; then
    # Keep the structured preflight/result JSON and drop per-query audit noise.
    rtk proxy find "$RUN_DIR/sql" -maxdepth 1 -type f -name '*.txt' -delete
  fi
  rtk proxy rm -rf "$RUN_DIR/auth"
  exit "$status"
}
trap cleanup EXIT INT TERM

QA_DB_CREATE_TARGET="$TARGET" QA_DB_CREATE_TEMPLATE="$SOURCE_DB" PGDATABASE=postgres \
  "$SCRIPT_DIR/guard-db.sh" --clone-from "$SOURCE_DB"
PGDATABASE=postgres rtk proxy createdb --template="$SOURCE_DB" "$TARGET"
db_created=1
"$SCRIPT_DIR/guard-db.sh"
rtk proxy rm -rf "$RUN_DIR/auth"
"$SCRIPT_DIR/start-stack.sh" "$TARGET"
stack_started=1
"$SCRIPT_DIR/guard-db.sh" --api --app
set +e
DATABASE_URL="$DATABASE_URL" rtk proxy pnpm -C tools/e2e exec tsx "$SCRIPT_DIR/dry-p2.ts" \
  >"$RUN_DIR/logs/dry-p2-${TARGET}.log" 2>&1
dry_status=$?
set -e
rtk proxy cat "$RUN_DIR/logs/dry-p2-${TARGET}.log"
if (( dry_status != 0 )); then
  printf 'DRY P-2 CHECK FAIL: see recorded result; cleanup will drop %s.\n' "$TARGET" >&2
  exit "$dry_status"
fi
printf 'DRY P-2 PASS: readiness was read on a disposable clone; cleanup will drop %s.\n' "$TARGET"

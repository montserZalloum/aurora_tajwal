#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET='tajwal_qa_amco_202607_snap_smoke_e7'
SOURCE='tajwal_qa_amco_202607'
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
db_created=0
stack_started=0
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  if (( stack_started )); then "$SCRIPT_DIR/stop-stack.sh" "$TARGET" || status=1; fi
  if (( db_created )); then
    (
      . "$SCRIPT_DIR/qa-env.sh" "$TARGET"
      PGDATABASE=postgres QA_DB_DROP_TARGET="$TARGET" "$SCRIPT_DIR/guard-db.sh" --drop
      PGDATABASE=postgres dropdb "$TARGET"
    ) || status=1
  fi
  exit "$status"
}
trap cleanup EXIT INT TERM

if [[ -n "$(lsof -nP -t -iTCP:"$AMCO_API_PORT" -sTCP:LISTEN 2>/dev/null || true)" || -n "$(lsof -nP -t -iTCP:"$AMCO_APP_PORT" -sTCP:LISTEN 2>/dev/null || true)" ]]; then
  echo 'E-7 smoke clone refused: API or app port is occupied.' >&2
  exit 1
fi
QA_DB_CREATE_TARGET="$TARGET" QA_DB_CREATE_TEMPLATE="$SOURCE" PGDATABASE=postgres "$SCRIPT_DIR/guard-db.sh" --clone-from "$SOURCE"
PGDATABASE=postgres createdb --template="$SOURCE" "$TARGET"
db_created=1
"$SCRIPT_DIR/guard-db.sh"
"$SCRIPT_DIR/start-stack.sh" "$TARGET"
stack_started=1
"$SCRIPT_DIR/guard-db.sh" --api --app
pnpm -C "$WORKTREE/tools/e2e" actions:smoke -- --only e7-name >"$RUN_DIR/logs/action-smoke-e7-name.log" 2>&1
cat "$RUN_DIR/logs/action-smoke-e7-name.log"
"$SCRIPT_DIR/stop-stack.sh" "$TARGET"
stack_started=0
printf 'E-7 custom-name action smoke PASS; disposable database %s will be dropped.\n' "$TARGET"

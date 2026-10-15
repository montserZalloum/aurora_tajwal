#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="tajwal_qa_shut0405_202605"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
port_pids() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u; }
if [[ -n "$(port_pids "$SHUT_API_PORT")" || -n "$(port_pids "$SHUT_APP_PORT")" ]]; then
  echo 'SHUT0405 April–May 2026 bootstrap refused: dedicated API or app port is already in use.' >&2
  exit 1
fi

mkdir -p "$RUN_DIR/logs" "$RUN_DIR/data" "$RUN_DIR/sql" "$RUN_DIR/snapshots"
existing="$(psql -d postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
[[ "$existing" == 0 ]] || { echo "$TARGET already exists; refusing to alter a database not created by this run." >&2; exit 1; }
QA_DB_CREATE_TARGET="$TARGET" QA_DB_CREATE_TEMPLATE=template0 PGDATABASE=postgres bash "$SCRIPT_DIR/guard-db.sh" --create-from-template0
PGDATABASE=postgres createdb --template=template0 "$TARGET"
bash "$SCRIPT_DIR/guard-db.sh"

bash "$SCRIPT_DIR/guard-db.sh"
pnpm -C "$WORKTREE/packages/contracts" build >"$RUN_DIR/logs/contracts-build.log" 2>&1
pnpm -C "$WORKTREE/packages/seed-data" build >"$RUN_DIR/logs/seed-data-build.log" 2>&1
bash "$SCRIPT_DIR/guard-db.sh"
pnpm -C "$WORKTREE/api" db:migrate >"$RUN_DIR/logs/migrate-${TARGET}.log" 2>&1
migration_head="$(psql -d "$TARGET" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
[[ "$migration_head" =~ ^[0-9]+$ ]] || { echo 'SHUT0405 April–May 2026 migration did not produce a schema head.' >&2; exit 1; }
printf 'MIGRATE PASS database=%s migration=%s\n' "$TARGET" "$migration_head"

bash "$SCRIPT_DIR/guard-db.sh"
pnpm -C "$WORKTREE/tools/e2e" exec tsx --tsconfig "$WORKTREE/api/tsconfig.json" "$SCRIPT_DIR/seed-p0.ts" >"$RUN_DIR/logs/p0-seed-${TARGET}.log" 2>&1
bash "$SCRIPT_DIR/guard-db.sh"
pnpm -C "$WORKTREE/tools/e2e" exec tsx "$SCRIPT_DIR/readback-p0.ts"
printf 'BOOTSTRAP PASS database=%s migration=%s seed=p0-only\n' "$TARGET" "$migration_head"

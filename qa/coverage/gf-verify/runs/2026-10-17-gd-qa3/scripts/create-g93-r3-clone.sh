#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
TARGET="tajwal_qa_gdv3_g93_r3"
TEMPLATE="tajwal_qa_maint05_202605_snap_world2"
MAINTENANCE_URL="postgres://tajwal:tajwal@localhost:5433/postgres"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
mkdir -p "$RUN_DIR/logs" "$RUN_DIR/snapshots"

exists="$(psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
[[ "$exists" == 0 ]] || { echo 'Fresh G-93 fix-round-3 clone already exists; refusing to reuse it.' >&2; exit 1; }
active="$(psql "$MAINTENANCE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${TEMPLATE}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
[[ "$active" == 0 ]] || { echo 'Maint May source snapshot has active connections; refusing to clone it.' >&2; exit 1; }
createdb --maintenance-db="$MAINTENANCE_URL" --template="$TEMPLATE" "$TARGET"

MIGRATION_URL="postgres://tajwal:tajwal@localhost:5433/${TARGET}"
if ! DATABASE_URL="$MIGRATION_URL" pnpm -C "$WORKTREE/api" db:migrate >"$RUN_DIR/logs/migrate-${TARGET}.log" 2>&1; then
  tail -80 "$RUN_DIR/logs/migrate-${TARGET}.log" >&2
  exit 1
fi
version="$(psql "$MIGRATION_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
[[ "$version" =~ ^[0-9]+$ ]] || { echo 'Could not verify migrated schema head.' >&2; exit 1; }
printf '%s\t%s\t%s\n' "$TARGET" "$TEMPLATE" "$version" | tee -a "$RUN_DIR/snapshots/database-clones.tsv"
"$SCRIPT_DIR/guard-db.sh" "$TARGET"

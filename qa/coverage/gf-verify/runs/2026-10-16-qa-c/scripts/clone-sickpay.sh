#!/usr/bin/env bash
set -euo pipefail

TARGET=tajwal_qa_gfvc_sickpay
SOURCE=tajwal_qa_maint05_202605_snap_computed_r2
RUN_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
WORKTREE="$(git -C "$RUN_DIR" rev-parse --show-toplevel)"

exists="$(psql postgres://tajwal:tajwal@localhost:5433/postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
[[ "$exists" == 0 ]] || { echo "$TARGET already exists; refusing to reuse or alter it." >&2; exit 1; }
active="$(psql postgres://tajwal:tajwal@localhost:5433/postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${SOURCE}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
[[ "$active" == 0 ]] || { echo "$SOURCE has active connections; refusing to clone it." >&2; exit 1; }
createdb --maintenance-db=postgres://tajwal:tajwal@localhost:5433/postgres --template="$SOURCE" "$TARGET"
DATABASE_URL="postgres://tajwal:tajwal@localhost:5433/${TARGET}" pnpm -C "$WORKTREE/api" db:migrate >"$RUN_DIR/logs/migrate-${TARGET}.log" 2>&1
version="$(psql "postgres://tajwal:tajwal@localhost:5433/${TARGET}" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
[[ "$version" =~ ^[0-9]+$ ]] || { echo "Could not verify migration head for $TARGET." >&2; exit 1; }
printf '%s\t%s\t%s\n' "$TARGET" "$SOURCE" "$version" | tee -a "$RUN_DIR/snapshots/database-clones.tsv"

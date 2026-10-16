#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
WORKTREE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
mkdir -p "$RUN_DIR/logs" "$RUN_DIR/snapshots"

create_clone() {
  local target="$1" template="$2" exists active
  case "$target" in tajwal_qa_gfvc_sick|tajwal_qa_gfvc_proration|tajwal_qa_gfvc_adv|tajwal_qa_gfvc_advpay|tajwal_qa_gfvc_advready|tajwal_qa_gfvc_code|tajwal_qa_gfvc_smoke) ;; *) echo 'Refused non-lane QA database name.' >&2; exit 1 ;; esac
  case "$template" in tajwal_qa_maint05_202605_snap_world2|tajwal_qa_shut0405_202605_snap_world|tajwal_qa_shut0405_202605_snap_computed|tajwal_qa_shut0405_202605_snap_sheets_r3|tajwal_qa_cemo_202607_snap_world|tajwal_qa_cemo_202607_snap_world_wc) ;; *) echo 'Refused unapproved snapshot template.' >&2; exit 1 ;; esac
  exists="$(psql postgres://tajwal:tajwal@localhost:5433/postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${target}'" | tr -d '\r\n')"
  [[ "$exists" == 0 ]] || { echo "$target already exists; refusing to reuse or alter it." >&2; exit 1; }
  active="$(psql postgres://tajwal:tajwal@localhost:5433/postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${template}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
  [[ "$active" == 0 ]] || { echo "$template has active connections; refusing to clone it." >&2; exit 1; }
  createdb --maintenance-db=postgres://tajwal:tajwal@localhost:5433/postgres --template="$template" "$target"
  DATABASE_URL="postgres://tajwal:tajwal@localhost:5433/${target}" pnpm -C "$WORKTREE/api" db:migrate >"$RUN_DIR/logs/migrate-${target}.log" 2>&1
  local version
  version="$(psql "postgres://tajwal:tajwal@localhost:5433/${target}" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT max(version)::text FROM schema_migration' | tr -d '\r\n')"
  [[ "$version" =~ ^[0-9]+$ ]] || { echo "Could not verify migration head for $target." >&2; exit 1; }
  printf '%s\t%s\t%s\n' "$target" "$template" "$version" | tee -a "$RUN_DIR/snapshots/database-clones.tsv"
}

if [[ "$#" == 2 ]]; then
  create_clone "$1" "$2"
elif [[ "$#" == 0 ]]; then
  create_clone tajwal_qa_gfvc_sick tajwal_qa_maint05_202605_snap_world2
  create_clone tajwal_qa_gfvc_proration tajwal_qa_maint05_202605_snap_world2
  create_clone tajwal_qa_gfvc_adv tajwal_qa_shut0405_202605_snap_world
  create_clone tajwal_qa_gfvc_advpay tajwal_qa_shut0405_202605_snap_computed
  create_clone tajwal_qa_gfvc_code tajwal_qa_cemo_202607_snap_world
  create_clone tajwal_qa_gfvc_smoke tajwal_qa_cemo_202607_snap_world_wc
else
  echo 'Pass exactly one target/template pair or no arguments.' >&2
  exit 1
fi

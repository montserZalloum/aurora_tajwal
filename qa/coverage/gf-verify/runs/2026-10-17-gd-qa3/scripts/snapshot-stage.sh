#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SOURCE="${1:-}"
TARGET="${2:-}"
case "$SOURCE" in tajwal_qa_gdv3_attfirst|tajwal_qa_gdv3_late|tajwal_qa_gdv3_t1_smoke|tajwal_qa_gdv3_g93_r3) ;; *) echo 'Refused non-lane snapshot source.' >&2; exit 1 ;; esac
case "$TARGET" in tajwal_qa_gdv3_attfirst_after_setup|tajwal_qa_gdv3_attfirst_after_g93|tajwal_qa_gdv3_late_after_import|tajwal_qa_gdv3_late_after_rerun|tajwal_qa_gdv3_late_after_correction|tajwal_qa_gdv3_g93_r3_after_case2) ;; *) echo 'Refused non-lane snapshot target.' >&2; exit 1 ;; esac
active="$(psql postgres://tajwal:tajwal@localhost:5433/postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_stat_activity WHERE datname='${SOURCE}' AND pid<>pg_backend_pid()" | tr -d '\r\n')"
[[ "$active" == 0 ]] || { echo 'Refused to snapshot a clone with active connections.' >&2; exit 1; }
exists="$(psql postgres://tajwal:tajwal@localhost:5433/postgres -X -q -A -t -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_database WHERE datname='${TARGET}'" | tr -d '\r\n')"
[[ "$exists" == 0 ]] || { echo 'Refused to overwrite a lane snapshot.' >&2; exit 1; }
createdb --maintenance-db=postgres://tajwal:tajwal@localhost:5433/postgres --template="$SOURCE" "$TARGET"
printf '%s\t%s\n' "$TARGET" "$SOURCE" | tee -a "$(cd -- "$SCRIPT_DIR/.." && pwd)/snapshots/stage-clones.tsv"

#!/usr/bin/env bash
# Check exact DB/worktree/port configuration. No clone, migrate, server start, or
# payroll mutation is performed by this guard.
set -euo pipefail

R2_SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
. "$R2_SCRIPT_DIR/qa-env-r2.sh" "${R2_DB:-tajwal_qa_gx_b1r2}"
MODE="${1:-preflight}"

[[ "$R2_DB" == 'tajwal_qa_gx_b1r2' ]] || { echo 'R2 guard refused: wrong DB.' >&2; exit 1; }
[[ "$R2_SOURCE_DB" == 'tajwal_qa_gx_b1_snap_final' ]] || { echo 'R2 guard refused: wrong immutable source snapshot.' >&2; exit 1; }
[[ "$PGDATABASE" == "$R2_DB" && "$QA_EXPECTED_DB" == "$R2_DB" && "$TAJWAL_E2E_EXPECTED_DB" == "$R2_DB" ]] || { echo 'R2 guard refused: database environment does not agree.' >&2; exit 1; }
[[ "$QA_API_PORT" == 3621 && "$QA_APP_PORT" == 4621 ]] || { echo 'R2 guard refused: unexpected lane ports.' >&2; exit 1; }

case "$MODE" in
  preflight|readonly)
    ;;
  clone|migrate|start|stop|snapshot|business-write)
    [[ "$R2_RELEASE_COMMIT" =~ ^[0-9a-f]{40}$ ]] || { echo 'R2 guard refused: await the orchestrator merge-commit release.' >&2; exit 1; }
    rtk git -C "$R2_WORKTREE" cat-file -e "$R2_RELEASE_COMMIT^{commit}"
    rtk git -C "$R2_WORKTREE" merge-base --is-ancestor "$R2_RELEASE_COMMIT" HEAD
    rtk git -C "$R2_WORKTREE" show "$R2_RELEASE_COMMIT:api/db/migrations/1282_client_final_classification_coverage.sql" >/dev/null
    ;;
  *)
    echo 'R2 guard refused: mode must be preflight, readonly, clone, migrate, start, stop, snapshot, or business-write.' >&2
    exit 1
    ;;
esac

printf 'R2 guards passed for mode=%s (DB=%s, API=%s, app=%s).\n' "$MODE" "$R2_DB" "$QA_API_PORT" "$QA_APP_PORT"

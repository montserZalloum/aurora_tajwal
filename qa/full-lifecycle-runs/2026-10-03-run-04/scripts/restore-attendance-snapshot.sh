#!/usr/bin/env bash
set -euo pipefail

EXPECTED_DB='tajwal_qa_e2e_r04'
SNAPSHOT_DB='tajwal_qa_e2e_r04_snap_attendance'

[[ "${QA_EXPECTED_DB:-}" == "$EXPECTED_DB" ]] || { echo 'restore guard FAILED: QA_EXPECTED_DB mismatch' >&2; exit 1; }
[[ "${TAJWAL_E2E_EXPECTED_DB:-}" == "$EXPECTED_DB" ]] || { echo 'restore guard FAILED: TAJWAL_E2E_EXPECTED_DB mismatch' >&2; exit 1; }
[[ "${PGDATABASE:-}" == "$EXPECTED_DB" ]] || { echo 'restore guard FAILED: PGDATABASE mismatch' >&2; exit 1; }
[[ "${DATABASE_URL:-}" == *"/$EXPECTED_DB"* ]] || { echo 'restore guard FAILED: DATABASE_URL mismatch' >&2; exit 1; }
[[ "${TAJWAL_E2E_WORKTREE:-}" == '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04' ]] || { echo 'restore guard FAILED: worktree mismatch' >&2; exit 1; }

api_pids="$(lsof -nP -t -iTCP:3400 -sTCP:LISTEN 2>/dev/null || true)"
app_pids="$(lsof -nP -t -iTCP:4573 -sTCP:LISTEN 2>/dev/null || true)"
[[ -z "$api_pids" ]] || { echo "restore guard FAILED: API port 3400 is still owned by $api_pids" >&2; exit 1; }
[[ -z "$app_pids" ]] || { echo "restore guard FAILED: app port 4573 is still owned by $app_pids" >&2; exit 1; }

maintenance_db="$(PGDATABASE=postgres PGAPPNAME=qa-r04-restore-guard psql -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_database()')"
[[ "$maintenance_db" == postgres ]] || { echo 'restore guard FAILED: maintenance connection is not postgres' >&2; exit 1; }

state="$(PGDATABASE=postgres PGAPPNAME=qa-r04-restore-guard psql -X -q -A -t -v ON_ERROR_STOP=1 -F '|' -c \
  "SELECT COALESCE((SELECT datname FROM pg_database WHERE datname = '$EXPECTED_DB'), ''), COALESCE((SELECT datname FROM pg_database WHERE datname = '$SNAPSHOT_DB'), ''), (SELECT count(*) FROM pg_stat_activity WHERE datname = '$EXPECTED_DB')")"
[[ "$state" == "$EXPECTED_DB|$SNAPSHOT_DB|0" ]] || { echo "restore guard FAILED: expected target+snapshot and zero target sessions; observed $state" >&2; exit 1; }

printf 'Restore guard OK: target=%s snapshot=%s target_sessions=0 ports=3400/4573 stopped\n' "$EXPECTED_DB" "$SNAPSHOT_DB"
dropdb --maintenance-db=postgres "$EXPECTED_DB"
createdb --maintenance-db=postgres --template="$SNAPSHOT_DB" "$EXPECTED_DB"

restored="$(PGDATABASE="$EXPECTED_DB" PGAPPNAME=qa-r04-restore-readback psql -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_database()')"
[[ "$restored" == "$EXPECTED_DB" ]] || { echo "restore readback FAILED: $restored" >&2; exit 1; }
printf 'Restored %s from %s; current_database=%s\n' "$EXPECTED_DB" "$SNAPSHOT_DB" "$restored"

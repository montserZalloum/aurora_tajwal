#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-${QA_EXPECTED_DB:-}}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"

actual="$(psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_database()')"
[[ "$actual" == "$EXPECTED_DB" ]] || { echo 'gd QA lane 3 database guard refused an unexpected database.' >&2; exit 1; }
[[ "$DATABASE_URL" == "postgres://tajwal:tajwal@localhost:5433/${EXPECTED_DB}" ]] || { echo 'gd QA lane 3 database guard refused a non-local QA URL.' >&2; exit 1; }

if [[ "${2:-}" == "--api" ]]; then
  status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' 'http://127.0.0.1:3753/api/health' || true)"
  [[ "$status" =~ ^2[0-9][0-9]$ ]] || { echo 'gd QA lane 3 API health check failed.' >&2; exit 1; }
fi
if [[ "${2:-}" == "--app" ]]; then
  status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' 'http://127.0.0.1:4953/' || true)"
  [[ "$status" =~ ^2[0-9][0-9]$ ]] || { echo 'gd QA lane 3 app health check failed.' >&2; exit 1; }
fi
printf 'GUARD PASS database=%s check=%s\n' "$EXPECTED_DB" "${2:-database}"

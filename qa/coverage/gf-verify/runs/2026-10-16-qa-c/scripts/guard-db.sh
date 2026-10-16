#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-${QA_EXPECTED_DB:-}}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"

actual="$(psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_database()')"
[[ "$actual" == "$EXPECTED_DB" ]] || { echo 'gf QA lane C database guard refused: URL resolved to an unexpected database.' >&2; exit 1; }
[[ "$DATABASE_URL" == "postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@localhost:${POSTGRES_PORT}/${EXPECTED_DB}" ]] || { echo 'gf QA lane C database guard refused: configured URL does not match the allowed local QA database.' >&2; exit 1; }

if [[ "${2:-}" == "--api" ]]; then
  status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:3743/api/health" || true)"
  [[ "$status" =~ ^2[0-9][0-9]$ ]] || { echo 'gf QA lane C API health check failed.' >&2; exit 1; }
fi
if [[ "${2:-}" == "--app" ]]; then
  status="$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' "http://127.0.0.1:4943/" || true)"
  [[ "$status" =~ ^2[0-9][0-9]$ ]] || { echo 'gf QA lane C app health check failed.' >&2; exit 1; }
fi
printf 'GUARD PASS database=%s api=%s app=%s\n' "$EXPECTED_DB" "${2:-not-checked}" "${2:-not-checked}"

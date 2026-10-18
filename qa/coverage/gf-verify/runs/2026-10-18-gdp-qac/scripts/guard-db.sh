#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-${QA_EXPECTED_DB:-}}"
. "$SCRIPT_DIR/qa-env.sh" "$TARGET"
actual="$(rtk psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_database()')"
[[ "$actual" == "$EXPECTED_DB" ]] || { echo 'GDP-QAC DB guard refused an unexpected URL target.' >&2; exit 1; }
[[ "$DATABASE_URL" == "postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@localhost:${POSTGRES_PORT}/${EXPECTED_DB}" ]] || { echo 'GDP-QAC DB guard refused an unexpected database URL.' >&2; exit 1; }
if [[ "${2:-}" == --api ]]; then
  status="$(rtk curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:3763/api/health || true)"
  [[ "$status" =~ ^2[0-9][0-9]$ ]] || exit 1
fi
if [[ "${2:-}" == --app ]]; then
  status="$(rtk curl -sS --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:4963/ || true)"
  [[ "$status" =~ ^2[0-9][0-9]$ ]] || exit 1
fi
printf 'GDP-QAC GUARD PASS database=%s\n' "$EXPECTED_DB"

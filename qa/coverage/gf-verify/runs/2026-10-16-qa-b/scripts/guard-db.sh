#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
EXPECTED_DB="${1:-${QA_EXPECTED_DB:-}}"
. "$SCRIPT_DIR/qa-env.sh" "$EXPECTED_DB"
database_in_url="$(python3 - <<'PY'
import os
from urllib.parse import urlsplit, unquote
print(unquote(urlsplit(os.environ['DATABASE_URL']).path.lstrip('/')))
PY
)"
[[ "$database_in_url" == "$EXPECTED_DB" && "$PGDATABASE" == "$EXPECTED_DB" ]] || {
  echo 'GF QA lane B database guard refused: URL, PGDATABASE and expected database disagree.' >&2
  exit 1
}
actual="$(psql -X -q -A -t -v ON_ERROR_STOP=1 -c 'SELECT current_database()')"
[[ "$actual" == "$EXPECTED_DB" ]] || { echo 'GF QA lane B database guard refused: PostgreSQL connected to another database.' >&2; exit 1; }
case "${2:-}" in
  --api)
    status="$(curl -sS --max-time 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${API_PORT}/api/health" || true)"
    [[ "$status" =~ ^2[0-9][0-9]$ ]] || { echo 'GF QA lane B API health check failed.' >&2; exit 1; }
    ;;
  --app)
    status="$(curl -sS --max-time 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:${APP_PORT}/api/health" || true)"
    [[ "$status" =~ ^2[0-9][0-9]$ ]] || { echo 'GF QA lane B app proxy health check failed.' >&2; exit 1; }
    ;;
  --api-app)
    for url in "http://127.0.0.1:${API_PORT}/api/health" "http://127.0.0.1:${APP_PORT}/api/health"; do
      status="$(curl -sS --max-time 3 -o /dev/null -w '%{http_code}' "$url" || true)"
      [[ "$status" =~ ^2[0-9][0-9]$ ]] || { echo 'GF QA lane B API/app health check failed.' >&2; exit 1; }
    done
    ;;
esac
printf 'GF QA lane B guard PASS database=%s\n' "$EXPECTED_DB"

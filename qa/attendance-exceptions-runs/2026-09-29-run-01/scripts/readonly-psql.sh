#!/usr/bin/env bash
set -euo pipefail
if [[ $# -ne 1 ]]; then echo 'Usage: readonly-psql.sh <SELECT statement>' >&2; exit 2; fi
case "$1" in
  [Ss][Ee][Ll][Ee][Cc][Tt]*|[Ww][Ii][Tt][Hh]*[Ss][Ee][Ll][Ee][Cc][Tt]*) ;;
  *) echo 'Read-only helper accepts SELECT or WITH statements only' >&2; exit 3 ;;
esac
exec psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -c "BEGIN READ ONLY; $1; COMMIT;"

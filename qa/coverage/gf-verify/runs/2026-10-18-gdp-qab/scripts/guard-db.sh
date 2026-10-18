#!/usr/bin/env bash
set -euo pipefail

EXPECTED_DB="${QA_EXPECTED_DB:-}"
case "$EXPECTED_DB" in
  tajwal_qa_gdpb_notyet|tajwal_qa_gdpb_transmitted|tajwal_qa_gdpb_proposed|tajwal_qa_gdpb_zerodelta|tajwal_qa_gdpb_transmitted_trace|tajwal_qa_gdpb_proposed_trace|tajwal_qa_gdpb_notyet_after_primary|tajwal_qa_gdpb_transmitted_after_g19|tajwal_qa_gdpb_proposed_after_recovery|tajwal_qa_gdpb_zerodelta_after_zero|tajwal_qa_gdpb_d1_notyet|tajwal_qa_gdpb_d1_transmitted|tajwal_qa_gdpb_d1_transmitted10|tajwal_qa_gdpb_d1_transmittedfull|tajwal_qa_gdpb_d1_notyet_after_case1|tajwal_qa_gdpb_d1_transmittedfull_after_g19) ;;
  *) echo 'G-82 QA lane B database guard refused: expected database is not allowlisted.' >&2; exit 1 ;;
esac
[[ "${PGDATABASE:-}" == "$EXPECTED_DB" ]] || { echo 'G-82 QA lane B database guard refused: PGDATABASE does not match QA_EXPECTED_DB.' >&2; exit 1; }
[[ -n "${DATABASE_URL:-}" ]] || { echo 'G-82 QA lane B database guard refused: DATABASE_URL is missing.' >&2; exit 1; }
URL_DB="$(python3 - <<'PY'
import os
from urllib.parse import urlsplit, unquote
parts = urlsplit(os.environ['DATABASE_URL'])
print(unquote(parts.path.lstrip('/')))
PY
)"
[[ "$URL_DB" == "$EXPECTED_DB" ]] || { echo 'G-82 QA lane B database guard refused: DATABASE_URL does not match QA_EXPECTED_DB.' >&2; exit 1; }
[[ "$EXPECTED_DB" == tajwal_qa_gdpb_* ]] || { echo 'G-82 QA lane B database guard refused: database is outside this lane.' >&2; exit 1; }
printf 'G-82 QA lane B DB GUARD PASS database=%s\n' "$EXPECTED_DB"

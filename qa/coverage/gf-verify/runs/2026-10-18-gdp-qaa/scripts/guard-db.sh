#!/usr/bin/env bash
set -euo pipefail

EXPECTED_DB="${QA_EXPECTED_DB:-}"
case "$EXPECTED_DB" in
  tajwal_qa_gdpa_gold05|tajwal_qa_gdpa_gold05_after_setup|tajwal_qa_gdpa_gold05_after_annual_late|tajwal_qa_gdpa_gold05_after_correction|tajwal_qa_gdpa_gold05_after_sick_r8_freeze|\
  tajwal_qa_gdpa_gold05_imp|tajwal_qa_gdpa_gold05_imp_after_setup|tajwal_qa_gdpa_gold05_imp_after_g93|tajwal_qa_gdpa_gold05_imp_after_sheets|tajwal_qa_gdpa_gold05_imp_after_audit|tajwal_qa_gdpa_gold05_imp_after_closed|tajwal_qa_gdpa_gold05_imp_after_controls)
    ;;
  *) echo 'GDP QA lane A database guard refused: expected database is not allowlisted.' >&2; exit 1 ;;
esac

[[ "${PGDATABASE:-}" == "$EXPECTED_DB" ]] || { echo 'GDP QA lane A database guard refused: PGDATABASE does not match QA_EXPECTED_DB.' >&2; exit 1; }
[[ -n "${DATABASE_URL:-}" ]] || { echo 'GDP QA lane A database guard refused: DATABASE_URL is missing.' >&2; exit 1; }
URL_DB="$(python3 - <<'PY'
import os
from urllib.parse import urlsplit, unquote
print(unquote(urlsplit(os.environ['DATABASE_URL']).path.lstrip('/')))
PY
)"
[[ "$URL_DB" == "$EXPECTED_DB" ]] || { echo 'GDP QA lane A database guard refused: DATABASE_URL does not match QA_EXPECTED_DB.' >&2; exit 1; }
[[ "$EXPECTED_DB" == tajwal_qa_gdpa_* ]] || { echo 'GDP QA lane A database guard refused: database is outside the lane prefix.' >&2; exit 1; }
printf 'GDPA DB GUARD PASS database=%s\n' "$EXPECTED_DB"

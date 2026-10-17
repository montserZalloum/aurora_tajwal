#!/usr/bin/env bash
set -euo pipefail

EXPECTED_DB="${QA_EXPECTED_DB:-}"
case "$EXPECTED_DB" in
  tajwal_qa_gdv1_gold05_202605|tajwal_qa_gdv1_gold05_202605_after_g91|tajwal_qa_gdv1_gold05_202605_retest|tajwal_qa_gdv1_gold05_202605_retest_after_g91|tajwal_qa_gdv1_gold05_202605_g82|tajwal_qa_gdv1_gold05_202605_g82b|tajwal_qa_gdv1_gold05_202605_g82c|tajwal_qa_gdv1_gold05_202605_g82d|tajwal_qa_gdv1_gold05_202605_g82e|tajwal_qa_gdv1_gold05_202605_g82f|tajwal_qa_gdv1_gold05_202605_g82g|tajwal_qa_gdv1_gold05_202605_g82h|tajwal_qa_gdv1_gold05_202605_g82i|tajwal_qa_gdv1_gold05_202605_g82j|tajwal_qa_gdv1_gold05_202605_g82j_after_g82_frozen|tajwal_qa_gdv1_phos_g92_control|tajwal_qa_gdv1_phos_g92_control_after_g92|tajwal_qa_gdv1_phos_g92_same|tajwal_qa_gdv1_phos_g92_same_after_g92|tajwal_qa_gdv1_phos_g92_same_retest|tajwal_qa_gdv1_phos_g92_same_retest_after_g92|tajwal_qa_gdv1_phos_g92_rate|tajwal_qa_gdv1_phos_g92_rate_after_g92|tajwal_qa_gdv1_phos_g92_mid|tajwal_qa_gdv1_phos_g92_mid_after_g92|tajwal_qa_gdv1_phos_g92_control_world|tajwal_qa_gdv1_phos_g92_control_world_after_g92|tajwal_qa_gdv1_phos_g92_same_world|tajwal_qa_gdv1_phos_g92_same_world_after_g92|tajwal_qa_gdv1_phos_g92_mid_world|tajwal_qa_gdv1_phos_g92_mid_world_after_g92|tajwal_qa_gdv1_phos_g92_rate_world|tajwal_qa_gdv1_phos_g92_rate_world_after_g92|tajwal_qa_gdv1_maint05_202605|tajwal_qa_gdv1_maint05_202605_after_g82|tajwal_qa_gdv1_maint05_202605_after_g82_frozen) ;;
  *) echo 'gd QA lane 1 database guard refused: expected database is not allowlisted.' >&2; exit 1 ;;
esac

[[ "${PGDATABASE:-}" == "$EXPECTED_DB" ]] || { echo 'gd QA lane 1 database guard refused: PGDATABASE does not match QA_EXPECTED_DB.' >&2; exit 1; }
[[ -n "${DATABASE_URL:-}" ]] || { echo 'gd QA lane 1 database guard refused: DATABASE_URL is missing.' >&2; exit 1; }
URL_DB="$(python3 - <<'PY'
import os
from urllib.parse import urlsplit, unquote
parts = urlsplit(os.environ['DATABASE_URL'])
print(unquote(parts.path.lstrip('/')))
PY
)"
[[ "$URL_DB" == "$EXPECTED_DB" ]] || { echo 'gd QA lane 1 database guard refused: DATABASE_URL does not match QA_EXPECTED_DB.' >&2; exit 1; }
[[ "$EXPECTED_DB" == tajwal_qa_gdv1_* ]] || { echo 'gd QA lane 1 database guard refused: database is outside the lane prefix.' >&2; exit 1; }
printf 'GDV1 DB GUARD PASS database=%s\n' "$EXPECTED_DB"

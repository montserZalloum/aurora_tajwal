#!/usr/bin/env bash
set -euo pipefail
R3_SMOKE_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
. "$R3_SMOKE_DIR/qa-env-r3.sh"
TOKEN="${1:-}"
case "$TOKEN" in a10-targeting|a9-fork|a9-fork-id|t2-read-empty|e2-display-name|e7-ocr-settlement|r5-pattern-period-fallback) ;; *) echo 'Smoke refused: token is outside the requested merge-validation set' >&2; exit 1;; esac
if [[ "$TOKEN" == a10-targeting ]]; then
  export TAJWAL_E2E_A10_RULE_SET_ID="$(rtk proxy python3 - "$R3_RUN_DIR/data/gx-b1-a9-fork-action-smoke.json" <<'PYSOURCE'
import json,re,sys
value=json.load(open(sys.argv[1]))['forkedDraftId']
assert re.fullmatch(r'[0-9A-HJKMNP-TV-Z]{26}',value)
print(value)
PYSOURCE
)"
  export TAJWAL_E2E_A10_SITE_ID="$(rtk proxy psql "$DATABASE_URL" -X -q -t -A -v ON_ERROR_STOP=1 <<'SQLSOURCE'
BEGIN READ ONLY;
SELECT id FROM site WHERE name_ar='الفوسفات — الشيدية' AND archived_at IS NULL;
ROLLBACK;
SQLSOURCE
)"
  [[ "$TAJWAL_E2E_A10_SITE_ID" =~ ^[0-9A-HJKMNP-TV-Z]{26}$ ]] || { echo 'Smoke refused: unique Phosphate site did not resolve' >&2; exit 1; }
fi
rtk proxy pnpm -C "$WORKTREE/tools/e2e" actions:smoke -- --only "$TOKEN" > "$R3_RUN_DIR/logs/smoke-$TOKEN.log" 2>&1
printf 'Completed requested smoke %s.\n' "$TOKEN"

#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
. "$SCRIPT_DIR/code-qa-env.sh" tajwal_qa_r02c_e20pay
"$SCRIPT_DIR/code-guard-db.sh" db
employee_name="$(python3 - "$WORKTREE/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json" <<'PYNAME'
import json, sys
doc = json.load(open(sys.argv[1], encoding='utf-8'))
row = next(item for item in doc['employees'] if item.get('alias', {}).get('value') == 'E20')
print(row['name']['value'])
PYNAME
)"
umask 077
psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -v e20_name="$employee_name" <<'SQL' > "$RUN_DIR/data/b4-e20-jul5-roster.json"
WITH target_person AS (
  SELECT id FROM person WHERE name_ar = :'e20_name'
), target_contract AS (
  SELECT ec.id
    FROM employment_contract ec
    JOIN target_person p ON p.id = ec.person_id
   WHERE ec.effective_from <= DATE '2026-07-05'
     AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-05')
   ORDER BY ec.effective_from DESC
   LIMIT 1
), roster AS (
  SELECT day.*
    FROM target_contract c
    CROSS JOIN LATERAL rostering_day(ARRAY[c.id]::text[], DATE '2026-07-05', DATE '2026-07-05', 'payroll') day
)
SELECT jsonb_build_object(
  'alias', 'E20', 'date', date::text, 'source', source, 'day_kind', day_kind,
  'pattern_code', pattern_code, 'roster_seconds', roster_seconds,
  'roster_hours', roster_seconds::numeric / 3600,
  'required_seconds', required_seconds,
  'required_hours', required_seconds::numeric / 3600
)::text
FROM roster;
SQL
cat "$RUN_DIR/data/b4-e20-jul5-roster.json"

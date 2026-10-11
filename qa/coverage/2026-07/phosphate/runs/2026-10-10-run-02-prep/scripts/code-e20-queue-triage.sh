#!/usr/bin/env bash
set -euo pipefail
RUN_DIR="/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r02-prep/qa/coverage/2026-07/phosphate/runs/2026-10-10-run-02-prep"
. "$RUN_DIR/scripts/code-qa-env.sh" tajwal_qa_r02c_e20pay
"$RUN_DIR/scripts/code-guard-db.sh" db
umask 077
mkdir -p "$RUN_DIR/data"
employee_name="$(python3 - "$WORKTREE/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json" <<'PYNAME'
import json, sys
doc = json.load(open(sys.argv[1], encoding='utf-8'))
row = next(item for item in doc['employees'] if item.get('alias', {}).get('value') == 'E20')
print(row['name']['value'])
PYNAME
)"
psql "$DATABASE_URL" -X -q -A -t -v ON_ERROR_STOP=1 -v e20_name="$employee_name" <<'SQL' > "$RUN_DIR/data/b2-e20-queue-triage.json"
WITH target_person AS (
  SELECT id FROM person WHERE name_ar = :'e20_name'
), item_rows AS (
  SELECT q.kind, q.status,
         q.person_id IS NOT NULL AS queue_person_present,
         q.site_id IS NOT NULL AS queue_site_present,
         q.department_id IS NOT NULL AS queue_department_present,
         pe.person_id IS NOT NULL AS punch_person_present,
         q.person_id = pe.person_id AS queue_person_matches_punch,
         pe.entry_date_provisional::text AS punch_date
    FROM review_queue_item q
    LEFT JOIN punch_event pe ON pe.id = q.subject_ref->>'punch_event_id'
   WHERE q.kind = 'unpaired_punch'
     AND q.status <> 'resolved'
     AND (q.person_id = (SELECT id FROM target_person)
       OR pe.person_id = (SELECT id FROM target_person))
)
SELECT jsonb_build_object(
  'alias', 'E20',
  'candidate_item_count', count(*),
  'items', coalesce(jsonb_agg(jsonb_build_object(
    'date', punch_date,
    'status', status,
    'queue_person_present', queue_person_present,
    'queue_site_present', queue_site_present,
    'queue_department_present', queue_department_present,
    'punch_person_present', punch_person_present,
    'queue_person_matches_punch', queue_person_matches_punch
  ) ORDER BY punch_date), '[]'::jsonb)
)::text
FROM item_rows;
SQL
cat "$RUN_DIR/data/b2-e20-queue-triage.json"

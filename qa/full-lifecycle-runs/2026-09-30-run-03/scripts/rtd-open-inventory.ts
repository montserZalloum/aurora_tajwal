import { writeFileSync } from 'node:fs'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03rt_open') throw new Error('R03 delta inventory requires guarded _open DB.')
const site = `(SELECT id FROM site WHERE code='QA-PHX-R03-S1')`
const sql = `SELECT COALESCE(json_agg(to_jsonb(x) ORDER BY x.queue_date,x.kind,x.alias,x.id),'[]'::json)::text
FROM (
  SELECT q.id,q.kind,q.status,q.period AS period_ref,
    substring(p.name_ar from '(QA-E0[1-4])') AS alias,
    COALESCE(q.subject_ref->>'entry_date',q.subject_ref->>'date',q.evidence->>'date',e.entry_date_provisional::text) AS queue_date,
    q.person_id,q.department_id,(q.department_id IS NULL) AS department_missing,
    q.subject_ref,e.source_row_no,e.cleaning_state,
    CASE WHEN e.id IS NULL THEN NULL ELSE EXISTS(
      SELECT 1 FROM punch_pair pp WHERE pp.superseded_by_pair_id IS NULL
        AND (pp.in_event_id=e.id OR pp.out_event_id=e.id)
    ) END AS event_has_active_pair
  FROM review_queue_item q
  LEFT JOIN punch_event e ON e.id=q.subject_ref->>'punch_event_id'
  LEFT JOIN person p ON p.id=COALESCE(q.person_id,e.person_id)
  WHERE q.site_id=${site} AND q.status='open'
    AND (q.period='2026-07' OR COALESCE(q.subject_ref->>'entry_date',q.subject_ref->>'date',q.evidence->>'date',e.entry_date_provisional::text) LIKE '2026-07%')
    AND (p.name_ar LIKE 'موظف اختبار QA-E0%' OR q.site_id=${site})
) x`
const read = readonlyQuery(sql, { name: 'rtd-open-july-items-before-lifecycle', config })
const rows = JSON.parse(read.result) as Array<Record<string, unknown>>
const output = { database: read.database, readOnly: true, period: '2026-07', openCount: rows.length,
  kindCounts: rows.reduce((counts: Record<string, number>, row: any) => (counts[row.kind] = (counts[row.kind] ?? 0) + 1, counts), {}),
  departmentlessUnpairedCount: rows.filter((row: any) => row.kind === 'unpaired_punch' && row.department_missing).length,
  rows, sqlEvidence: read.path }
writeFileSync(`${runDir}/data/RTD-open-inventory.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)

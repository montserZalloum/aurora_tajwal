import { writeFileSync } from 'node:fs'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03rt_open') throw new Error('Rtd final readback refuses a non-open retest database.')
const selectedIds = ['01M3V206F7YYB6GX0KFZTPYNSW', '01M3V2074NJ499RAK4WXJE35MJ']
const sql = `
  SELECT json_build_object(
    'database', current_database(),
    'period', (
      SELECT json_build_object('department_id',department_id,'year_month',year_month,'status',status,
        'proposed_by',proposed_by,'approved_by',approved_by,'snapshot_run_id',snapshot_run_id)
      FROM accounting_period
      WHERE department_id='01M3S26RHCWPVWE3P008EWRHBP' AND year_month='2026-07'
    ),
    'selected_t7_rows', (
      SELECT COALESCE(json_agg(json_build_object('id',id,'kind',kind,'status',status,'department_id',department_id) ORDER BY id),'[]'::json)
      FROM review_queue_item WHERE id IN ('${selectedIds.join("','")}')
    ),
    'july_qa_queue_counts', (
      SELECT COALESCE(json_agg(to_jsonb(x) ORDER BY x.kind),'[]'::json)
      FROM (
        SELECT q.kind,q.status,count(*) AS count
        FROM review_queue_item q
        WHERE q.site_id=(SELECT id FROM site WHERE code='QA-PHX-R03-S1')
          AND q.period='2026-07'
          AND (q.person_id IN (SELECT id FROM person WHERE name_ar LIKE 'موظف اختبار QA-E0%')
               OR q.id IN ('${selectedIds.join("','")}'))
        GROUP BY q.kind,q.status
      ) x
    ),
    'july_qa_attendance_status_counts', (
      SELECT COALESCE(json_agg(to_jsonb(x) ORDER BY x.status),'[]'::json)
      FROM (
        SELECT ar.status,count(*) AS count
        FROM attendance_record ar
        JOIN person p ON p.id=ar.person_id
        WHERE ar.site_id=(SELECT id FROM site WHERE code='QA-PHX-R03-S1')
          AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
          AND p.name_ar LIKE 'موظف اختبار QA-E0%'
        GROUP BY ar.status
      ) x
    )
  )::text
`
const result = JSON.parse(readonlyQuery(sql, { name: 'rtd-final-period-queue-attendance-readback', config }).result.trim())
const output = { readOnlySql: true, ...result }
writeFileSync(`${runDir}/data/RTD-final-state-readback.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)

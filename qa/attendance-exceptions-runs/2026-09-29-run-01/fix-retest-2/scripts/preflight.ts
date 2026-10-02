import { writeFileSync } from 'node:fs'
import { loadConfig, readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int/tools/e2e/index.ts'

const config = loadConfig()
const run = config.runDir
function read(name: string, sql: string) {
  const result = readonlyQuery(sql, { name, config })
  return JSON.parse(result.result)
}
const baseline = read('RT2-baseline-classification', `WITH d AS (
  SELECT substring(p.name_ar from 'QP1-E0[1-6]') alias, c.entry_date,
    c.roster_day_kind, c.actual_seconds, c.basic_seconds, c.overtime_seconds,
    c.rest_day_seconds, c.holiday_seconds, c.ph_allowance_seconds,
    c.midnight_split_applied, c.midnight_split_source,
    ar.device_seconds, ar.payable_seconds, ar.status
  FROM day_classification c JOIN person p ON p.id=c.person_id
  JOIN attendance_record ar ON ar.id=c.attendance_record_id
  WHERE p.name_ar LIKE '%QP1-E0%' AND c.entry_date BETWEEN '2026-06-01' AND '2026-07-31'
) SELECT json_build_object(
  'june15to18',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.entry_date),'[]'::json) FROM d x WHERE entry_date BETWEEN '2026-06-15' AND '2026-06-18'),
  'allHoliday',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.entry_date),'[]'::json) FROM d x WHERE holiday_seconds>0 OR ph_allowance_seconds>0),
  'phantom',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.entry_date),'[]'::json) FROM d x WHERE entry_date NOT IN ('2026-06-16','2026-06-17') AND (holiday_seconds>0 OR ph_allowance_seconds>0)),
  'counts',(SELECT json_build_object('classified',count(*),'holidayRows',count(*) FILTER (WHERE holiday_seconds>0),'julyHolidayRows',count(*) FILTER (WHERE entry_date BETWEEN '2026-07-01' AND '2026-07-31' AND holiday_seconds>0)) FROM d)
)`)
const people = read('RT2-cohort-scope', `SELECT json_object_agg(alias, row_to_json(x)) FROM (
  SELECT substring(p.name_ar from 'QP1-E0[1-6]') alias, p.master_job_number job, p.id person_id,
    s.name_ar site, d.name_ar department, d.code department_code
  FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.is_primary
  JOIN department d ON d.id=ec.department_id JOIN site s ON s.id=d.site_id
  WHERE p.name_ar LIKE '%QP1-E0%'
) x`)
const schema = read('RT2-relevant-schema', `SELECT json_object_agg(table_name, cols) FROM (
  SELECT table_name, json_agg(column_name ORDER BY ordinal_position) cols
  FROM information_schema.columns WHERE table_schema='public' AND table_name IN
  ('holiday','holiday_client_recognition','review_queue_item','punch_pair','punch_event','attendance_record','day_classification','payslip_line','payroll_run','accounting_period')
  GROUP BY table_name
) x`)
console.log(JSON.stringify({baseline,people,schema}))
const unresolved = read('RT2-unresolved-inventory', `SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.kind,x.period),'[]'::json) FROM (
  SELECT substring(p.name_ar from 'QP1-E0[1-6]') alias, q.kind, q.status, q.period,
    q.subject_ref
  FROM review_queue_item q JOIN person p ON p.id=q.person_id
  WHERE p.name_ar LIKE '%QP1-E0%' AND q.kind IN ('unpaired_punch','orphan_out','stray_in')
    AND q.status='open'
) x`)
writeFileSync(`${run}/data/preflight.json`, JSON.stringify({baseline,people,schema,unresolved},null,2)+'\n',{mode:0o600})
console.log(JSON.stringify({baseline,people,schema,unresolvedCount:unresolved.length}))

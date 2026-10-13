import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_jpmc_202607') throw new Error('Rest readback requires the guarded JPMC working database.')
const runFiles = ['albayda', 'shadeeh'].map((site) => JSON.parse(
  readFileSync(path.join(config.runDir, 'data', `stage1-p2-${site}-run.json`), 'utf8'),
) as { site: string; department_id: string; persisted_runs: Array<{ id: string }> })
const runValues = runFiles.map((item) => {
  const run = item.persisted_runs[0]
  if (!run) throw new Error(`Missing persisted run for ${item.site}`)
  return `('${run.id.replaceAll("'", "''")}','${item.site.replaceAll("'", "''")}')`
}).join(',')
const sql = `
WITH aliases(alias,job_number) AS (SELECT 'J'||lpad(n::text,2,'0'),(89999+n)::text FROM generate_series(1,27) n),
runs(id,site) AS (VALUES ${runValues})
SELECT json_build_object(
  'database',current_database(),
  'rows',COALESCE(json_agg(json_build_object(
    'alias',a.alias,'site',r.site,'payroll_run_id',pr.id,'payslip_id',ps.id,'payslip_status',ps.status,
    'attendance_type',ec.attendance_type,'hire_date',p.hire_date::text,'contract_start',ec.effective_from::text,
    'employed_days',re.employed_days,'calendar_days',re.calendar_days,'roster_seconds',re.roster_seconds,
    'nominal_day_seconds',re.nominal_day_seconds,'unclamped_gap_seconds',re.unclamped_gap_seconds,
    'gap_seconds',re.gap_seconds,'proration_kind',re.proration_kind,'completion_ratio',re.completion_ratio::text,
    'entitled_seconds',re.entitled_seconds,'entitled_hours',(re.entitled_seconds::numeric/3600)::text,
    'min_qualifying_days',re.min_qualifying_days,'weeks',re.weeks,
    'lines',COALESCE((SELECT json_agg(json_build_object(
      'line_id',sl.id,'line_type',sl.line_type,'quantity_seconds',sl.quantity_seconds,
      'quantity_hours',CASE WHEN sl.quantity_seconds IS NOT NULL THEN (sl.quantity_seconds::numeric/3600)::text ELSE NULL END,
      'unit_rate',sl.unit_rate::text,'amount',sl.amount::text,'exact_amount',sl.exact_amount::text,
      'rule_id',sl.rule_id,'rule_set_id',sl.rule_set_id,'rule_set_version',sl.rule_set_version,'trace_id',sl.trace_id
    ) ORDER BY sl.sequence) FROM payslip_line sl WHERE sl.payslip_id=ps.id),'[]'::json)
  ) ORDER BY a.alias),'[]'::json)
)::text
FROM aliases a
JOIN person p ON p.master_job_number=a.job_number
JOIN payslip ps ON ps.person_id=p.id
JOIN runs r ON r.id=ps.payroll_run_id
JOIN payroll_run pr ON pr.id=ps.payroll_run_id
JOIN employment_contract ec ON ec.id=ps.employment_contract_id AND ec.person_id=p.id
LEFT JOIN rest_entitlement re ON re.payslip_id=ps.id
`
const raw = readonlyQuery(sql, { name: 'stage1-jpmc-p2-monthly-rest-entitlement-readback', config }).result.trim()
const value = JSON.parse(raw) as { database: string; rows: Array<Record<string, unknown>> }
if (value.database !== config.expectedDb || value.rows.length !== 27) {
  throw new Error(`Expected 27 payslip/rest-entitlement rows in ${config.expectedDb}; got ${value.rows.length}.`)
}
const outputPath = path.join(config.runDir, 'data/stage1-p2-rest-entitlements-readback.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`JPMC P-2 REST READBACK PASS database=${value.database} payslip_rows=${value.rows.length}\n`)

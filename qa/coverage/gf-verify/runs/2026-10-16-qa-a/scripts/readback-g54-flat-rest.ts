import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_g54_jpmc07') throw new Error('G-54 read-back requires the guarded JPMC July clone.')
const preflight = JSON.parse(readFileSync(path.join(config.runDir, 'data/g54-jpmc-preflight.json'), 'utf8')) as {
  sites: Array<{ siteId: string; siteName: string; ruleSetId: string }>
}
const siteIds = preflight.sites.map(site => `'${site.siteId.replaceAll("'", "''")}'`).join(',')
const departmentSql = `SELECT COALESCE(json_agg(json_build_object('id',d.id,'siteId',d.site_id,'name',d.name_ar)
  ORDER BY d.site_id),'[]'::json)::text FROM department d
  WHERE d.site_id IN (${siteIds}) AND EXISTS (SELECT 1 FROM daily_sheet ds WHERE ds.department_id=d.id
    AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01')`
const departmentRead = readonlyQuery(departmentSql, { name: 'g54-flat-rest-departments', config })
const departments = JSON.parse(departmentRead.result) as Array<{ id: string; siteId: string; name: string }>
const departmentIds = departments.map(row => `'${row.id.replaceAll("'", "''")}'`).join(',')
const targetRunsSql = `SELECT COALESCE(json_agg(json_build_object('id',pr.id,'sequence',pr.sequence,'status',pr.status,
  'departmentId',ap.department_id,'month',ap.year_month,'approvalBasisRows',
  (SELECT count(*) FROM payroll_run_approval_basis b WHERE b.payroll_run_id=pr.id)) ORDER BY ap.department_id),'[]'::json)::text
  FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
  WHERE ap.year_month='2026-07' AND ap.department_id IN (${departmentIds})
    AND pr.sequence=(SELECT max(pr2.sequence) FROM payroll_run pr2 WHERE pr2.accounting_period_id=pr.accounting_period_id)`
const targetRunsRead = readonlyQuery(targetRunsSql, { name: 'g54-flat-rest-target-runs', config })
const runs = JSON.parse(targetRunsRead.result) as Array<Record<string, unknown>>
const runIds = runs.map(row => `'${String(row.id).replaceAll("'", "''")}'`).join(',')
const linesSql = `SELECT COALESCE(json_agg(json_build_object('site',s.name_ar,'attendanceType',ec.attendance_type,
  'quantitySeconds',l.quantity_seconds,'quantityHours',l.quantity_seconds::numeric/3600,'unitRate',l.unit_rate,
  'amount',l.amount,'exactAmount',l.exact_amount,'parameters',r.parameters,'templateVersion',rt.template_version)
  ORDER BY s.name_ar,l.id),'[]'::json)::text FROM payroll_run pr JOIN payslip ps ON ps.payroll_run_id=pr.id
  JOIN employment_contract ec ON ec.id=ps.employment_contract_id JOIN site s ON s.id=ec.site_id
  JOIN payslip_line l ON l.payslip_id=ps.id AND l.line_type='rest_day_work'
  LEFT JOIN rule r ON r.id=l.rule_id LEFT JOIN rule_template rt ON rt.id=r.template_id
  WHERE pr.id IN (${runIds}) AND ec.attendance_type='يوميات'`
const dailyLinesRead = readonlyQuery(linesSql, { name: 'g54-flat-rest-daily-lines', config })
const dailyRestLines = JSON.parse(dailyLinesRead.result) as Array<Record<string, unknown>>
const approvalsSql = `SELECT COALESCE(json_agg(json_build_object('departmentId',d.id,'sheets',x.sheets,
  'completedInstances',x.completed_instances,'incompleteInstances',x.incomplete_instances) ORDER BY d.id),'[]'::json)::text
  FROM department d JOIN LATERAL (SELECT count(DISTINCT ds.id)::int AS sheets,
    count(DISTINCT ai.id) FILTER (WHERE ai.state='completed')::int AS completed_instances,
    count(DISTINCT ai.id) FILTER (WHERE ai.state<>'completed')::int AS incomplete_instances
    FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
    WHERE ds.department_id=d.id AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01') x ON true
  WHERE d.id IN (${departmentIds})`
const approvalsRead = readonlyQuery(approvalsSql, { name: 'g54-flat-rest-approval-readback', config })
const approvals = JSON.parse(approvalsRead.result) as Array<Record<string, unknown>>
const rulesSql = `SELECT COALESCE(json_agg(json_build_object('site',s.name_ar,'siteId',s.id,'ruleSetId',sp.rule_set_id,
  'ruleSetStatus',rs.status,'ruleId',r.id,'parameters',r.parameters,'targeting',r.targeting,'templateVersion',rt.template_version)
  ORDER BY s.name_ar),'[]'::json)::text FROM site s JOIN site_profile sp ON sp.id=s.profile_id
  JOIN rule_set rs ON rs.id=sp.rule_set_id JOIN rule r ON r.rule_set_id=rs.id
  JOIN rule_template rt ON rt.id=r.template_id
  WHERE s.id IN (${siteIds}) AND r.kind='rest_day_multiplier' AND r.archived_at IS NULL`
const rulesRead = readonlyQuery(rulesSql, { name: 'g54-flat-rest-profile-rule-readback', config })
const rules = JSON.parse(rulesRead.result) as Array<Record<string, unknown>>
const passed = runs.length === 2 && runs.every(row => row.status === 'completed' && Number(row.approvalBasisRows) > 0)
  && dailyRestLines.length > 0 && dailyRestLines.every(row => String(row.unitRate) === '1.00000000000000000000')
  && approvals.length === 2 && approvals.every(row => Number(row.sheets) === 31
    && Number(row.completedInstances) === 31 && Number(row.incompleteInstances) === 0)
const verdict = passed ? 'VERIFIED' : dailyRestLines.length === 0 ? 'BLOCKED' : 'FAILED'
const evidence = {
  gap: 'G-54', verdict, classification: verdict === 'BLOCKED' ? 'environment' : verdict === 'FAILED' ? 'product' : null,
  database: config.expectedDb,
  case: 'JPMC July K daily-wage rest rule edited through A-10 to flat 1.00 JOD/hour, then P-2 recomputed both approved site periods.',
  departments, runs, rules, dailyRestLines, approvals,
  blocker: 'A-10 stored flat_per_hour=1.0000 in the site profile draft; the approved July fixture has no daily-wage rest_day_work lines, so P-2 produced no line to verify the hourly price.',
  sqlEvidence: [departmentRead, targetRunsRead, dailyLinesRead, approvalsRead, rulesRead].map(row => path.relative(config.runDir, row.path).split(path.sep).join('/')),
}
const output = path.join(config.runDir, 'data/g54-jpmc-flat-rest-retest.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ gap: evidence.gap, verdict, runCount: runs.length, ruleCount: rules.length,
  dailyRestLineCount: dailyRestLines.length, approvals }) + '\n')

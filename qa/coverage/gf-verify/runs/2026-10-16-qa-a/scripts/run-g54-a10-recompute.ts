import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a10, p2 } from '../../../../../../tools/e2e/actions/index.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_g54_jpmc07') throw new HarnessError('CONFIGURATION', 'G-54 requires the guarded JPMC approved-sheet clone.')

type SiteRule = {
  siteId: string
  siteName: string
  ruleSetId: string
  ruleId: string
  priority: number
  parameters: Record<string, unknown>
}
const preflight = JSON.parse(readFileSync(path.join(config.runDir, 'data/g54-jpmc-preflight.json'), 'utf8')) as {
  database: string
  sites: SiteRule[]
  approvalSummary: Array<{ departmentId: string; sheets: number; completedApprovalInstances: number; incompleteApprovalInstances: number }>
  approvalSteps: Array<{ ordinal: number; stationKind: string; roleCode: string; routedSheets: number; completedSteps: number }>
}
if (preflight.database !== config.expectedDb || preflight.sites.length !== 2
  || preflight.approvalSummary.length !== 2
  || preflight.approvalSummary.some(row => row.sheets !== 31 || row.completedApprovalInstances !== 31 || row.incompleteApprovalInstances !== 0)
  || preflight.approvalSteps.length !== 4
  || preflight.approvalSteps.some(row => row.routedSheets !== 62 || row.completedSteps !== 62)) {
  throw new HarnessError('DATABASE', `G-54 preflight needs both July site approval chains complete before P-2: ${JSON.stringify({ approvals: preflight.approvalSummary, steps: preflight.approvalSteps })}.`)
}

const departmentSql = `
  SELECT COALESCE(json_agg(json_build_object('id',d.id,'name',d.name_ar,'siteId',d.site_id,'site',s.name_ar)
    ORDER BY s.name_ar,d.name_ar),'[]'::json)::text
  FROM department d JOIN site s ON s.id=d.site_id
  WHERE s.id IN (${preflight.sites.map(row => `'${row.siteId.replaceAll("'", "''")}'`).join(',')})
    AND EXISTS (SELECT 1 FROM daily_sheet ds WHERE ds.department_id=d.id
      AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01')
`
const departmentRead = readonlyQuery(departmentSql, { name: 'g54-jpmc-department-scope', config })
const departments = JSON.parse(departmentRead.result.trim()) as Array<{ id: string; name: string; siteId: string; site: string }>
if (departments.length !== 2) throw new HarnessError('CONFIGURATION', `Expected one July daily-sheet department for each JPMC site, got ${departments.length}.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
const outcomes: Array<Record<string, unknown>> = []
const tracePath = path.join(config.runDir, 'traces/g54-jpmc-flat-rest-a10-p2.zip')
let traceStarted = false
try {
  const page = await loginAs(context, 'U-104', config)
  await context.tracing.startChunk({ title: 'G-54 A-10 flat JOD per hour rule and P-2 recompute' })
  traceStarted = true
  for (const site of preflight.sites) {
    const siteKey = site.siteName.includes('الأبيض') ? 'albayad' : 'shadeeh'
    const department = departments.find(row => row.siteId === site.siteId)
    if (!department) throw new HarnessError('CONFIGURATION', `No signed-sheet department found for ${site.siteName}.`)
    const before = await a10.readRuleEditor(page, { ruleSetId: site.ruleSetId, ruleId: site.ruleId }, { config })
    if (before.kind !== 'rest_day_multiplier') throw new HarnessError('UI_FEEDBACK_MISMATCH', `A-10 did not open the K rest rule for ${site.siteName}.`)
    const edited = await a10.editRule(page, {
      ruleId: site.ruleId,
      ruleSetId: site.ruleSetId,
      kind: 'rest_day_multiplier',
      template: 'default · v2',
      priority: site.priority,
      targeting: { conditions: [
        { attribute: 'site', operator: 'eq', value: site.siteId },
        { attribute: 'attendance_type', operator: 'eq', value: 'يوميات' },
      ] },
      parameters: { enabled: true, variant: 'flat_per_hour', multiplier: '0.5714', flat_hourly: '1.0000' },
      notes: 'G-54 retest: K daily-wage rest work uses the written flat 1.00 JOD/hour rate.',
    }, { config, evidence: 'shot', evidenceKey: `g54-a10-flat-rest-${siteKey}` })
    if (edited.status < 200 || edited.status >= 300) throw new HarnessError('UI_FEEDBACK_MISMATCH', `A-10 save returned HTTP ${edited.status} for ${site.siteName}.`)
    const reread = await a10.readRuleEditor(page, { ruleSetId: site.ruleSetId, ruleId: site.ruleId }, { config })
    const run = await p2.runPayroll(page, { month: '2026-07', scope: department.id, stage: 'audit' }, { config, evidence: 'none' })
    const screenshot = path.join(config.runDir, 'screenshots', `g54-jpmc-${siteKey}-p2-recompute.png`)
    await page.addStyleTag({ content: 'main table thead th:first-child,main table tbody td:first-child{visibility:hidden!important}aside>div:last-child{visibility:hidden!important}' })
    await page.screenshot({ path: screenshot, animations: 'disabled', fullPage: true })
    outcomes.push({ site: site.siteName, siteId: site.siteId, departmentId: department.id, department: department.name,
      ruleId: site.ruleId, before, a10HttpStatus: edited.status, reread, p2: { id: run.id, sequence: run.sequence,
        status: run.status, haltCount: run.halts.length, responseStatus: run.response.status ?? null }, screenshot: path.relative(config.runDir, screenshot).split(path.sep).join('/') })
  }
} finally {
  if (traceStarted) {
    await context.tracing.stopChunk({ path: tracePath })
    sanitizeTraceArchive(tracePath, { identifiers: [
      ...preflight.sites.flatMap(site => [site.siteId, site.ruleSetId, site.ruleId]),
      ...departments.map(department => department.id),
      ...Array.from({ length: 40 }, (_, index) => String(90000 + index)),
    ] })
  }
  await closeContext(context)
  await browser.close()
}

const runIds = outcomes.map(row => `'${String((row.p2 as Record<string, unknown>).id).replaceAll("'", "''")}'`).join(',')
const sql = `
WITH target_runs AS (
  SELECT pr.id,pr.sequence,pr.status,ap.department_id,ap.year_month
    FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
   WHERE pr.id IN (${runIds})
), rule_rows AS (
  SELECT s.name_ar AS site_name,s.id AS site_id,sp.rule_set_id,r.id AS rule_id,r.parameters,
         rt.template_version,r.targeting
    FROM site s JOIN site_profile sp ON sp.id=s.profile_id
    JOIN rule r ON r.rule_set_id=sp.rule_set_id
    JOIN rule_template rt ON rt.id=r.template_id
   WHERE r.kind='rest_day_multiplier' AND r.archived_at IS NULL
     AND r.targeting @> jsonb_build_object('all',jsonb_build_array(
       jsonb_build_object('op','eq','attr','site','value',s.id),
       jsonb_build_object('op','eq','attr','attendance_type','value','يوميات')))
), rest_lines AS (
  SELECT 'J'||lpad((p.master_job_number::integer-89999)::text,2,'0') AS alias,
         s.name_ar AS site,ec.attendance_type,tr.id AS payroll_run_id,tr.sequence,tr.status AS run_status,
         l.quantity_seconds,(l.quantity_seconds::numeric/3600)::text AS quantity_hours,
         l.unit_rate::text,l.amount::text,l.exact_amount::text,l.rule_id,l.rule_set_id,
         r.parameters AS applied_rule_parameters,rt.template_version
    FROM target_runs tr JOIN payslip ps ON ps.payroll_run_id=tr.id
    JOIN person p ON p.id=ps.person_id JOIN employment_contract ec ON ec.id=ps.employment_contract_id
    JOIN site s ON s.id=ec.site_id
    JOIN payslip_line l ON l.payslip_id=ps.id AND l.line_type='rest_day_work'
    LEFT JOIN rule r ON r.id=l.rule_id LEFT JOIN rule_template rt ON rt.id=r.template_id
   WHERE ec.attendance_type='يوميات'
), run_basis AS (
  SELECT tr.id AS payroll_run_id,count(b.payroll_run_id)::int AS approval_basis_rows
    FROM target_runs tr LEFT JOIN payroll_run_approval_basis b ON b.payroll_run_id=tr.id
   GROUP BY tr.id
), approvals AS (
  SELECT d.id AS department_id,count(DISTINCT ds.id)::int AS sheets,
         count(DISTINCT ai.id) FILTER (WHERE ai.state='completed')::int AS completed_instances,
         count(DISTINCT ai.id) FILTER (WHERE ai.state<>'completed')::int AS incomplete_instances
    FROM department d JOIN site s ON s.id=d.site_id
    JOIN daily_sheet ds ON ds.department_id=d.id
    LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
   WHERE ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01'
     AND s.id IN (${preflight.sites.map(row => `'${row.siteId.replaceAll("'", "''")}'`).join(',')})
   GROUP BY d.id
)
SELECT json_build_object('database',current_database(),
  'runs',(SELECT COALESCE(json_agg(json_build_object('id',id,'sequence',sequence,'status',status,'departmentId',department_id,
    'month',year_month,'approvalBasisRows',(SELECT approval_basis_rows FROM run_basis WHERE payroll_run_id=id) ORDER BY department_id),'[]'::json) FROM target_runs),
  'rules',(SELECT COALESCE(json_agg(json_build_object('site',site_name,'siteId',site_id,'ruleSetId',rule_set_id,'ruleId',rule_id,
    'parameters',parameters,'templateVersion',template_version,'targeting',targeting) ORDER BY site_name),'[]'::json) FROM rule_rows),
  'dailyRestLines',(SELECT COALESCE(json_agg(json_build_object('alias',alias,'site',site,'runId',payroll_run_id,'sequence',sequence,
    'runStatus',run_status,'attendanceType',attendance_type,'quantitySeconds',quantity_seconds,'quantityHours',quantity_hours,
    'unitRate',unit_rate,'amount',amount,'exactAmount',exact_amount,'ruleId',rule_id,'ruleSetId',rule_set_id,
    'parameters',applied_rule_parameters,'templateVersion',template_version) ORDER BY site,alias),'[]'::json) FROM rest_lines),
  'approvals',(SELECT COALESCE(json_agg(json_build_object('departmentId',department_id,'sheets',sheets,
    'completedInstances',completed_instances,'incompleteInstances',incomplete_instances) ORDER BY department_id),'[]'::json) FROM approvals)
)::text
`
const raw = readonlyQuery(sql, { name: 'g54-jpmc-flat-rest-recompute-readback', config })
const readback = JSON.parse(raw.result.trim()) as {
  database: string
  runs: Array<{ id: string; status: string; approvalBasisRows: number }>
  rules: Array<{ parameters: Record<string, unknown>; templateVersion: number }>
  dailyRestLines: Array<{ quantityHours: string; unitRate: string; exactAmount: string; parameters: Record<string, unknown>; templateVersion: number }>
  approvals: Array<{ sheets: number; completedInstances: number; incompleteInstances: number }>
}
const passed = readback.database === config.expectedDb && outcomes.length === 2
  && outcomes.every(row => Number((row.p2 as Record<string, unknown>).haltCount) === 0)
  && readback.runs.length === 2 && readback.runs.every(row => row.approvalBasisRows > 0)
  && readback.rules.length === 2 && readback.rules.every(row => row.templateVersion === 2
    && row.parameters.enabled === true && row.parameters.variant === 'flat_per_hour' && row.parameters.flat_hourly === '1.0000')
  && readback.dailyRestLines.length > 0 && readback.dailyRestLines.every(line => line.unitRate === '1.0000'
    && line.templateVersion === 2 && line.parameters.variant === 'flat_per_hour' && line.parameters.flat_hourly === '1.0000'
    && Math.abs(Number(line.exactAmount) - Number(line.quantityHours)) < 0.0000001)
  && readback.approvals.length === 2 && readback.approvals.every(row => row.sheets === 31 && row.completedInstances === 31 && row.incompleteInstances === 0)
const fixtureBlocked = readback.dailyRestLines.length === 0
const verdict = passed ? 'VERIFIED' : fixtureBlocked ? 'BLOCKED' : 'FAILED'
const evidence = { gap: 'G-54', verdict, classification: fixtureBlocked ? 'environment' : passed ? null : 'product', database: config.expectedDb,
  case: 'JPMC July K daily-wage rest-day rule edited in A-10 to flat 1.00 JOD/hour, then P-2 recomputed both approved site periods.',
  outcomes, readback, sqlEvidence: path.relative(config.runDir, raw.path).split(path.sep).join('/') }
const output = path.join(config.runDir, 'data/g54-jpmc-flat-rest-retest.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ gap: evidence.gap, verdict: evidence.verdict, runs: readback.runs,
  ruleCount: readback.rules.length, restLineCount: readback.dailyRestLines.length, approvalSummary: readback.approvals,
  sqlEvidence: evidence.sqlEvidence }) + '\n')
if (!passed && verdict === 'FAILED') throw new HarnessError('DATABASE', `G-54 expected exact flat JOD/hour pricing with complete approval basis; got ${JSON.stringify({ runs: readback.runs, rules: readback.rules, dailyRestLines: readback.dailyRestLines, approvals: readback.approvals })}.`)

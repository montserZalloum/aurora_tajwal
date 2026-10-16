import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { classification, p2, t4 } from '../../../../../../tools/e2e/actions/index.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../tools/e2e/nav.js'
import { step, sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_g64_gas05') throw new HarnessError('CONFIGURATION', 'G-64 requires the guarded GAS May approved-sheet clone.')

const runDir = config.runDir
const sourceDir = path.resolve(config.worktree, 'qa/coverage/2026-05/gas/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(sourceDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { name: string } }
  persons: Array<{ alias: string; jobNumber: string; id?: string; primaryContractId?: string; name?: string }>
}
const expected = JSON.parse(readFileSync(path.join(sourceDir, 'calc/expected.json'), 'utf8')) as {
  employees: Array<{ alias: string; attendance_type: string; classification_totals_hours: Record<string, string>; payslip_lines: Record<string, { system_by_written_rule?: { amount?: string } }> }>
}
const targetAliases = ['G02', 'G06', 'G13', 'G04']
const jobByAlias = new Map(world.persons.map(person => [person.alias, person.jobNumber]))
const personByAlias = new Map(world.persons.map(person => [person.alias, person]))
for (const alias of targetAliases) if (!jobByAlias.has(alias)) throw new HarnessError('CONFIGURATION', `The source run has no ${alias} alias.`)

const department = world.scope.department.name
const quote = (value: string) => value.replaceAll("'", "''")
const departmentSql = quote(department)
const beforeRaw = readonlyQuery(`
SELECT json_build_object(
  'database',current_database(),
  'sheets',(SELECT count(*)::int FROM daily_sheet ds JOIN department d ON d.id=ds.department_id
    WHERE d.name_ar='${departmentSql}' AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
  'approvalInstances',(SELECT count(DISTINCT ai.id)::int FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
    JOIN department d ON d.id=ds.department_id WHERE d.name_ar='${departmentSql}' AND ds.sheet_date>=DATE '2026-05-01'
    AND ds.sheet_date<DATE '2026-06-01'),
  'completedInstances',(SELECT count(DISTINCT ai.id)::int FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
    JOIN department d ON d.id=ds.department_id WHERE d.name_ar='${departmentSql}' AND ds.sheet_date>=DATE '2026-05-01'
    AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),
  'incompleteInstances',(SELECT count(DISTINCT ai.id)::int FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
    JOIN department d ON d.id=ds.department_id WHERE d.name_ar='${departmentSql}' AND ds.sheet_date>=DATE '2026-05-01'
    AND ds.sheet_date<DATE '2026-06-01' AND ai.state<>'completed'),
  'routeStages',(SELECT count(DISTINCT ais.ordinal)::int FROM approval_instance_step ais JOIN approval_instance ai ON ai.id=ais.instance_id
    JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id JOIN department d ON d.id=ds.department_id
    WHERE d.name_ar='${departmentSql}' AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
  'existingPayrollRuns',(SELECT count(*)::int FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
    JOIN department d ON d.id=ap.department_id WHERE d.name_ar='${departmentSql}' AND ap.year_month='2026-05')
)::text
`, { name: 'g64-gas-approved-source-preflight', config })
const before = JSON.parse(beforeRaw.result.trim()) as Record<string, unknown>
if (before.database !== config.expectedDb || before.sheets !== 31 || before.approvalInstances !== 31
  || before.completedInstances !== 31 || before.incompleteInstances !== 0 || before.routeStages !== 4
  || before.existingPayrollRuns !== 0) {
  throw new HarnessError('DATABASE', `G-64 needs the untouched 31-sheet/4-stage approval source and no existing payroll run: ${JSON.stringify(before)}.`)
}

const expectedTargets = targetAliases.map(alias => {
  const employee = expected.employees.find(row => row.alias === alias)
  if (!employee) throw new HarnessError('CONFIGURATION', `The written-rule oracle has no ${alias} row.`)
  return {
    alias,
    attendanceType: employee.attendance_type,
    classificationHours: employee.classification_totals_hours,
    basicJod: employee.payslip_lines.basic?.system_by_written_rule?.amount ?? null,
    overtimeJod: employee.payslip_lines.overtime?.system_by_written_rule?.amount ?? null,
    grossJod: employee.payslip_lines.gross?.system_by_written_rule?.amount ?? null,
  }
})

const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-140' })
const payrollContext = await createContext(browser, { config, userId: 'QA-GAS05-PAYROLL' })
let classificationResult: Record<string, unknown> | null = null
let t4Outcomes: Array<Record<string, unknown>> = []
let hrError: string | null = null
let p2Result: Record<string, unknown> | null = null
let p2Error: string | null = null

try {
  const hrPage = await loginAs(hrContext, 'U-140', config)
  await gotoScreen(hrPage, 'T-4', {}, { config })
  await hrPage.addStyleTag({ content: 'main h1,main h2,main h3{filter:blur(10px)!important}main table thead th:first-child,main table tbody td:first-child{filter:blur(10px)!important}[data-testid="t4-person-search"],[data-testid="t4-person-search-input"]{filter:blur(10px)!important}' })
  try {
    await step(hrPage, {
      name: 'G-64 GAS May contract-day classification read', actor: 'Project manager U-140', screen: 'T-4',
      action: 'refresh classification and read K daily-wage plus shift PH control',
      expected: 'K daily-wage PH-overlay dates have no holiday seconds; a shift contract retains PH seconds',
    }, async () => {
      classificationResult = await classification.runClassificationScope(hrPage, { departmentName: department, period: '2026-05' }, { config, evidence: 'none' }) as unknown as Record<string, unknown>
      for (const alias of targetAliases) {
        const result = await t4.readEmployeeMonth(hrPage, { alias: jobByAlias.get(alias)!, month: '2026-05' }, { config, evidence: 'none' })
        const safeRows = result.rows.map((row: unknown) => scrubPrivate(row))
        t4Outcomes.push({ alias, totals: scrubPrivate(result.totals), rows: safeRows })
        if (alias === 'G02') {
          await hrPage.screenshot({ path: path.join(runDir, 'screenshots/g64-gas-t4-daily-wage.png'), animations: 'disabled', fullPage: true })
        }
      }
      return { classification: classificationResult, targets: t4Outcomes.map(row => ({ alias: row.alias, totals: row.totals })) }
    }, config, { evidence: 'full', evidenceKey: 'g64-gas-t4-classification' })
  } catch (error) {
    hrError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  }

  const payrollPage = await loginAs(payrollContext, 'QA-GAS05-PAYROLL', config)
  await gotoScreen(payrollPage, 'P-2', {}, { config })
  await payrollPage.addStyleTag({ content: 'main h1,main h2,main h3{filter:blur(10px)!important}main table thead th:first-child,main table tbody td:first-child{visibility:hidden!important}aside>div:last-child{visibility:hidden!important}' })
  try {
    await step(payrollPage, {
      name: 'G-64 GAS May payroll recompute', actor: 'QA-GAS05-PAYROLL', screen: 'P-2',
      action: 'recompute GAS CYLINDER May audit payroll',
      expected: 'daily-wage PH premium delta is removed while shift PH stays and the 31-sheet approval basis remains intact',
    }, async () => {
      const result = await p2.runPayroll(payrollPage, { month: '2026-05', scope: department, stage: 'audit' }, { config, evidence: 'none' }) as unknown as Record<string, unknown>
      p2Result = { sequence: result.sequence ?? null, status: result.status ?? null, haltCount: Array.isArray(result.halts) ? result.halts.length : null }
      return p2Result
    }, config, { evidence: 'full', evidenceKey: 'g64-gas-p2-recompute' })
  } catch (error) {
    p2Error = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  }
} finally {
  await closeContext(hrContext)
  await closeContext(payrollContext)
  await browser.close()
}

const identifierValues = [...personByAlias.values()].flatMap(person => [person.id, person.primaryContractId, person.jobNumber, person.name])
for (const trace of ['g64-gas-t4-classification', 'g64-gas-p2-recompute']) {
  const tracePath = path.join(runDir, 'traces', `${trace}.zip`)
  sanitizeTraceArchive(tracePath, { identifiers: identifierValues.filter((value): value is string => Boolean(value)) })
}

const afterRaw = readonlyQuery(`
WITH latest AS (
  SELECT DISTINCT ON (ap.id) pr.id,pr.sequence,pr.status,ap.id AS period_id,ap.department_id,ap.year_month
    FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
    JOIN department d ON d.id=ap.department_id
   WHERE d.name_ar='${departmentSql}' AND ap.year_month='2026-05'
   ORDER BY ap.id,pr.sequence DESC
), targets AS (
  SELECT p.id AS person_id,
    CASE RIGHT(p.master_job_number::text,2) WHEN '01' THEN 'G02' WHEN '03' THEN 'G04' WHEN '05' THEN 'G06' WHEN '12' THEN 'G13' END AS alias
    FROM person p WHERE p.master_job_number::text ~ '^900[0-9][0-9]$' AND RIGHT(p.master_job_number::text,2) IN ('01','03','05','12')
), classes AS (
  SELECT t.alias,ec.attendance_type,dc.entry_date,dc.roster_day_kind,dc.actual_seconds,dc.basic_seconds,dc.overtime_seconds,
         dc.rest_day_seconds,dc.holiday_seconds,dc.classification_source,dc.qualifies_as_worked_day
    FROM targets t JOIN day_classification dc ON dc.person_id=t.person_id
    JOIN employment_contract ec ON ec.id=dc.employment_contract_id
   WHERE dc.entry_date>=DATE '2026-05-25' AND dc.entry_date<=DATE '2026-05-30'
), slip_totals AS (
  SELECT t.alias,ps.status,ps.gross::text AS gross,ps.deductions::text AS deductions,ps.net::text AS net,
         COALESCE(json_agg(json_build_object('lineType',pl.line_type,'quantitySeconds',pl.quantity_seconds,
           'unitRate',pl.unit_rate::text,'amount',pl.amount::text,'exactAmount',pl.exact_amount::text)
           ORDER BY pl.line_type) FILTER (WHERE pl.id IS NOT NULL),'[]'::json) AS lines
    FROM targets t JOIN payslip ps ON ps.person_id=t.person_id JOIN latest lr ON lr.id=ps.payroll_run_id
    LEFT JOIN payslip_line pl ON pl.payslip_id=ps.id
   GROUP BY t.alias,ps.status,ps.gross,ps.deductions,ps.net
), approvals AS (
  SELECT d.name_ar AS department,count(DISTINCT ds.id)::int AS sheets,
         count(DISTINCT ai.id) FILTER (WHERE ai.state='completed')::int AS completed_instances,
         count(DISTINCT ai.id) FILTER (WHERE ai.state<>'completed')::int AS incomplete_instances
    FROM department d JOIN daily_sheet ds ON ds.department_id=d.id LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
   WHERE d.name_ar='${departmentSql}' AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'
   GROUP BY d.name_ar
), approval_steps AS (
  SELECT ais.ordinal,st.station_kind,role.code AS role_code,count(DISTINCT ai.daily_sheet_id)::int AS routed_sheets,
         count(DISTINCT ai.daily_sheet_id) FILTER (WHERE aa.id IS NOT NULL)::int AS completed_steps
    FROM department d JOIN daily_sheet ds ON ds.department_id=d.id JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
    JOIN approval_instance_step ais ON ais.instance_id=ai.id JOIN approval_station st ON st.id=ais.station_id
    JOIN role ON role.id=st.role_id LEFT JOIN approval_action aa ON aa.instance_id=ai.id AND aa.station_id=st.id
   WHERE d.name_ar='${departmentSql}' AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'
   GROUP BY ais.ordinal,st.station_kind,role.code
)
SELECT json_build_object(
  'database',current_database(),
  'classifierVersion',classifier_version(),
  'runs',(SELECT COALESCE(json_agg(json_build_object('sequence',sequence,'status',status,'month',year_month)),'[]'::json) FROM latest),
  'runApprovalBasis',(SELECT count(*)::int FROM payroll_run_approval_basis b JOIN latest lr ON lr.id=b.payroll_run_id),
  'classes',(SELECT COALESCE(json_agg(json_build_object('alias',alias,'attendanceType',attendance_type,'date',entry_date,
    'rosterDayKind',roster_day_kind,'actualSeconds',actual_seconds,'basicSeconds',basic_seconds,'overtimeSeconds',overtime_seconds,
    'restDaySeconds',rest_day_seconds,'holidaySeconds',holiday_seconds,'source',classification_source,
    'workedDay',qualifies_as_worked_day) ORDER BY alias,entry_date),'[]'::json) FROM classes),
  'slips',(SELECT COALESCE(json_agg(json_build_object('alias',alias,'status',status,'gross',gross,'deductions',deductions,'net',net,'lines',lines)
    ORDER BY alias),'[]'::json) FROM slip_totals),
  'approvalSummary',(SELECT COALESCE(json_agg(json_build_object('department',department,'sheets',sheets,
    'completedInstances',completed_instances,'incompleteInstances',incomplete_instances)),'[]'::json) FROM approvals),
  'approvalSteps',(SELECT COALESCE(json_agg(json_build_object('ordinal',ordinal,'stationKind',station_kind,'role',role_code,
    'routedSheets',routed_sheets,'completedSteps',completed_steps) ORDER BY ordinal),'[]'::json) FROM approval_steps)
)::text
`, { name: 'g64-gas-may-classification-payroll-readback', config })
const readback = JSON.parse(afterRaw.result.trim()) as Record<string, any>

const evidence = {
  gap: 'G-64', database: config.expectedDb, case: 'GAS May K crew PH overlay; daily-wage vs shift control',
  expectedFromWrittenRuleOracle: expectedTargets,
  before, classification: classificationResult, t4: t4Outcomes, hrError, p2: p2Result, p2Error,
  readback, sqlEvidence: path.relative(runDir, afterRaw.path).split(path.sep).join('/'),
  traceEvidence: ['traces/g64-gas-t4-classification.zip','traces/g64-gas-p2-recompute.zip'],
  verdict: 'PENDING',
}
const output = path.join(runDir, 'data/g64-gas-retest.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ gap: evidence.gap, classification: classificationResult, hrError,
  p2: p2Result, p2Error, runs: readback.runs, classes: readback.classes, slips: readback.slips,
  approvalSummary: readback.approvalSummary, approvalSteps: readback.approvalSteps,
  runApprovalBasis: readback.runApprovalBasis, sqlEvidence: evidence.sqlEvidence })}\n`)

const expectedGross = new Map(expectedTargets.map(row => [row.alias, row.grossJod]))
const actualGross = new Map<string, string>((readback.slips ?? []).map((row: Record<string, string>) => [row.alias, row.gross]))
const dailyAliases = new Set(['G02','G06','G13'])
const dailyClasses = (readback.classes ?? []).filter((row: Record<string, any>) => dailyAliases.has(row.alias))
const shiftClasses = (readback.classes ?? []).filter((row: Record<string, any>) => row.alias === 'G04')
const totalsMatch = ['G02','G06','G13'].every(alias => expectedGross.get(alias) !== null && actualGross.get(alias) === expectedGross.get(alias))
const noDailyHoliday = dailyClasses.length > 0 && dailyClasses.every((row: Record<string, any>) => Number(row.holidaySeconds) === 0)
const shiftStillHoliday = shiftClasses.some((row: Record<string, any>) => Number(row.holidaySeconds) > 0)
const routePass = readback.approvalSummary?.length === 1 && readback.approvalSummary[0].sheets === 31
  && readback.approvalSummary[0].completedInstances === 31 && readback.approvalSummary[0].incompleteInstances === 0
  && readback.approvalSteps?.length === 4 && readback.approvalSteps.every((row: Record<string, any>) => row.routedSheets === 31 && row.completedSteps === 31)
const runPass = readback.runs?.length === 1 && readback.runs[0].status === 'completed' && readback.runApprovalBasis === 31
const passed = !hrError && !p2Error && runPass && totalsMatch && noDailyHoliday && shiftStillHoliday && routePass
evidence.verdict = passed ? 'PASS' : 'BLOCKED/FAIL — inspect classification freshness, frozen client-final dates, and actual results'
writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
if (!passed) process.exitCode = 1

function scrubPrivate(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrubPrivate)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !/(?:^|_)(?:id|name|number|job|person|contract|department|site|client)(?:$|_)/i.test(key)
      && !/(?:Id|Name|Number|Job|Person|Contract|Department|Site|Client)$/.test(key))
    .map(([key, item]) => [key, scrubPrivate(item)]))
}

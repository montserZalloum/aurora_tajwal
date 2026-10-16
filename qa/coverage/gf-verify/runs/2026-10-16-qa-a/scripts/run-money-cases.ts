import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2, p4 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loadConfig, assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { step } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

type GapCase = 'G79' | 'G80'

const config = loadConfig()
assertGuardedDatabase(config)
const gap = process.env.TAJWAL_GAP as GapCase | undefined
if (!gap || !['G79', 'G80'].includes(gap)) throw new HarnessError('CONFIGURATION', 'Set TAJWAL_GAP to G79 or G80.')
if (config.expectedDb !== 'tajwal_qa_gfva_gold05_may') throw new HarnessError('CONFIGURATION', `${gap} requires the guarded Golden May clone.`)

const departmentId = '01M4XVRAWMNHY9SFP870TVN9T1'
const employees = gap === 'G79'
  ? [{ alias: 'D05', jobNumber: '90004' }, { alias: 'D08', jobNumber: '90007' }, { alias: 'D09', jobNumber: '90008' }]
  : [{ alias: 'D11', jobNumber: '90010' }, { alias: 'D12', jobNumber: '90011' }, { alias: 'D13', jobNumber: '90012' }]
const actor = 'QA-GOLD05-PAYROLL'
let runId: string | null = null
let actionOutcome: Record<string, unknown> | null = null
let actionError: string | null = null

if (process.env.TAJWAL_SKIP_ACTION === '1') {
  actionOutcome = { reusedEarlierBrowserStep: true }
} else {
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: actor })
  try {
    const page = await loginAs(context, actor, config)
    try {
      actionOutcome = await step(page, {
        name: `${gap} Golden May payroll recompute and payslip review`,
        actor: `${actor} / payroll accountant`,
        screen: 'P-2 → P-4',
        action: `${gap} approved May P-2 audit recompute and P-4 line review`,
        expected: gap === 'G79'
          ? 'D05, D08 and D09 show approved settlement components in the income-tax base.'
          : 'D11, D12 and D13 rest-day work is priced at the personal daily rate.',
      }, async () => {
        const run = await p2.runPayroll(page, { month: '2026-05', scope: departmentId, stage: 'audit' }, { config, evidence: 'none' })
        runId = run.id
        const payslips: Array<Record<string, unknown>> = []
        for (const employee of employees) {
          const slip = await p4.readPayslip(page, { person: employee.jobNumber, month: '2026-05' }, { config, evidence: 'none' })
          payslips.push({
            alias: employee.alias,
            status: slip.status,
            relevantLines: slip.lines.filter((line) => gap === 'G79'
              ? /ضريبة|settlement|تسوية/i.test(String(line.type))
              : /راحة|rest/i.test(String(line.type))).map((line) => ({
                type: line.type,
                quantity: line.quantity,
                amount: line.amount,
              })),
          })
        }
        return { sequence: run.sequence, status: run.status, haltCount: run.halts.length, payslips }
      }, config, { evidence: 'full' }) as Record<string, unknown>
    } catch (error) {
      actionError = error instanceof Error ? `${error.name}: ${error.message}` : 'Unclassified action failure.'
    }
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const idFilter = runId && /^[0-9A-Z]{26}$/.test(runId) ? `AND r.id = ${quote(runId)}` : "AND r.version_kind = 'audit'"
const aliases = employees.map((employee) => `WHEN p.master_job_number = ${quote(employee.jobNumber)} THEN ${quote(employee.alias)}`).join('\n')
const employeeFilter = employees.map((employee) => quote(employee.jobNumber)).join(', ')
const sql = gap === 'G79' ? `
  WITH run_pick AS (
    SELECT r.id, r.version_kind, r.sequence, r.status
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id=${quote(departmentId)} AND ap.year_month='2026-05' ${idFilter}
     ORDER BY r.started_at DESC, r.sequence DESC LIMIT 1
  ), definition AS (
    SELECT line_types_included
      FROM taxable_base_definition
     WHERE legal_entity_id='00000000000000000000000000'
       AND valid_from <= DATE '2026-05-31' AND (valid_to IS NULL OR DATE '2026-05-31' < valid_to)
     ORDER BY valid_from DESC LIMIT 1
  ), employee_tax AS (
    SELECT CASE ${aliases} END AS alias,
           SUM(pl.exact_amount) FILTER (WHERE pl.payable AND pl.line_type = ANY(def.line_types_included)) AS taxable_base,
           SUM(pl.exact_amount) FILTER (WHERE pl.payable AND pl.line_type='settlement_component') AS p7_amount,
           SUM(pl.exact_amount) FILTER (WHERE pl.line_type='income_tax') AS actual_tax
      FROM run_pick rp JOIN payslip ps ON ps.payroll_run_id=rp.id
      JOIN person p ON p.id=ps.person_id JOIN payslip_line pl ON pl.payslip_id=ps.id
      CROSS JOIN definition def
     WHERE p.master_job_number IN (${employeeFilter})
     GROUP BY p.master_job_number
  )
  SELECT json_build_object(
    'database', current_database(),
    'run', (SELECT json_build_object('versionKind',version_kind,'sequence',sequence,'status',status) FROM run_pick),
    'employees', COALESCE((SELECT json_agg(json_build_object('alias',alias,'taxableBase',taxable_base::text,
      'p7SettlementAmount',COALESCE(p7_amount,0)::text,'actualTax',COALESCE(actual_tax,0)::text) ORDER BY alias) FROM employee_tax), '[]'::json),
    'taxDefinition', (SELECT line_types_included::text FROM definition),
    'brackets', (SELECT COALESCE(json_agg(json_build_object('lower',lower::text,'upper',upper::text,
      'rate',rate::text,'annualExemption',annual_exemption::text) ORDER BY sequence),'[]'::json)
      FROM income_tax_bracket WHERE legal_entity_id='00000000000000000000000000'
        AND valid_from <= DATE '2026-05-31' AND (valid_to IS NULL OR DATE '2026-05-31' < valid_to)),
    'approvalStatus', json_build_object(
      'runBasisRows', (SELECT count(*) FROM run_pick rp JOIN payroll_run_approval_basis b ON b.payroll_run_id=rp.id),
      'periodSheets', (SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=${quote(departmentId)} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
      'sheetStatusCounts', (SELECT COALESCE(json_agg(json_build_object('status',status,'count',sheet_count) ORDER BY status),'[]'::json)
        FROM (SELECT ds.status,count(*)::int AS sheet_count FROM daily_sheet ds WHERE ds.department_id=${quote(departmentId)}
          AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' GROUP BY ds.status) status_counts),
      'completedApprovalInstances', (SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=${quote(departmentId)} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),
      'incompleteApprovalInstances', (SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=${quote(departmentId)} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state<>'completed'),
      'routeSteps', COALESCE((SELECT json_agg(json_build_object('ordinal',route.ordinal,'stationKind',route.station_kind,
        'roleCode',route.role_code,'routedSheets',route.routed_sheets,'completedSteps',route.completed_steps) ORDER BY route.ordinal)
        FROM (SELECT ais.ordinal, st.station_kind, role.code AS role_code,
          count(DISTINCT ai.daily_sheet_id)::int AS routed_sheets,
          count(DISTINCT ai.daily_sheet_id) FILTER (WHERE aa.id IS NOT NULL)::int AS completed_steps
          FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
          JOIN approval_instance_step ais ON ais.instance_id=ai.id
          JOIN approval_station st ON st.id=ais.station_id JOIN role ON role.id=st.role_id
          LEFT JOIN approval_action aa ON aa.instance_id=ai.id AND aa.station_id=st.id AND aa.decision='approve'
          WHERE ds.department_id=${quote(departmentId)} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'
          GROUP BY ais.ordinal,st.station_kind,role.code) route), '[]'::json)
    ),
    'legacyRunBasisStatus', (SELECT json_build_object('basisRows',count(*),
      'approvedSheets',count(*) FILTER (WHERE ds.status='approved'),
      'completedApprovalInstances',count(*) FILTER (WHERE ai.state='completed'),
      'incompleteApprovalInstances',count(*) FILTER (WHERE ai.state IS DISTINCT FROM 'completed'))
      FROM run_pick rp JOIN payroll_run_approval_basis b ON b.payroll_run_id=rp.id
      JOIN daily_sheet ds ON ds.id=b.daily_sheet_id LEFT JOIN approval_instance ai ON ai.id=b.approval_instance_id)
  )::text
` : `
  WITH run_pick AS (
    SELECT r.id, r.version_kind, r.sequence, r.status
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id=${quote(departmentId)} AND ap.year_month='2026-05' ${idFilter}
     ORDER BY r.started_at DESC, r.sequence DESC LIMIT 1
  )
  SELECT json_build_object(
    'database', current_database(),
    'run', (SELECT json_build_object('versionKind',version_kind,'sequence',sequence,'status',status) FROM run_pick),
    'employees', COALESCE((SELECT json_agg(json_build_object('alias',alias,
      'restSeconds',rest_seconds,'restHours',(rest_seconds::numeric / 3600)::text,'unitRate',unit_rate::text,
      'exactAmount',exact_amount::text,'displayAmount',display_amount::text,'payable',payable)
      ORDER BY master_job_number) FROM (
        SELECT CASE ${aliases} END AS alias, p.master_job_number,
          SUM(pl.quantity_seconds)::int AS rest_seconds,
          MIN(pl.unit_rate) AS unit_rate,
          SUM(pl.exact_amount) AS exact_amount, SUM(pl.amount) AS display_amount,
          BOOL_AND(pl.payable) AS payable
        FROM run_pick rp JOIN payslip ps ON ps.payroll_run_id=rp.id
      JOIN person p ON p.id=ps.person_id JOIN payslip_line pl ON pl.payslip_id=ps.id
        WHERE p.master_job_number IN (${employeeFilter}) AND pl.line_type='rest_day_work'
        GROUP BY p.master_job_number
      ) rest_lines), '[]'::json),
    'attendanceInput', COALESCE((SELECT json_agg(json_build_object('alias',CASE ${aliases} END,
      'entryDate',ar.entry_date,'rosterDayKind',dc.roster_day_kind,'restSeconds',dc.rest_day_seconds,
      'payableSeconds',ar.payable_seconds) ORDER BY p.master_job_number)
      FROM attendance_record ar JOIN day_classification dc ON dc.attendance_record_id=ar.id
      JOIN person p ON p.id=ar.person_id WHERE p.master_job_number IN (${employeeFilter})
        AND ar.entry_date=DATE '2026-05-29'), '[]'::json),
    'approvalStatus', json_build_object(
      'runBasisRows', (SELECT count(*) FROM run_pick rp JOIN payroll_run_approval_basis b ON b.payroll_run_id=rp.id),
      'periodSheets', (SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=${quote(departmentId)} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
      'sheetStatusCounts', (SELECT COALESCE(json_agg(json_build_object('status',status,'count',sheet_count) ORDER BY status),'[]'::json)
        FROM (SELECT ds.status,count(*)::int AS sheet_count FROM daily_sheet ds WHERE ds.department_id=${quote(departmentId)}
          AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' GROUP BY ds.status) status_counts),
      'completedApprovalInstances', (SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=${quote(departmentId)} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),
      'incompleteApprovalInstances', (SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=${quote(departmentId)} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state<>'completed'),
      'routeSteps', COALESCE((SELECT json_agg(json_build_object('ordinal',route.ordinal,'stationKind',route.station_kind,
        'roleCode',route.role_code,'routedSheets',route.routed_sheets,'completedSteps',route.completed_steps) ORDER BY route.ordinal)
        FROM (SELECT ais.ordinal, st.station_kind, role.code AS role_code,
          count(DISTINCT ai.daily_sheet_id)::int AS routed_sheets,
          count(DISTINCT ai.daily_sheet_id) FILTER (WHERE aa.id IS NOT NULL)::int AS completed_steps
          FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
          JOIN approval_instance_step ais ON ais.instance_id=ai.id
          JOIN approval_station st ON st.id=ais.station_id JOIN role ON role.id=st.role_id
          LEFT JOIN approval_action aa ON aa.instance_id=ai.id AND aa.station_id=st.id AND aa.decision='approve'
          WHERE ds.department_id=${quote(departmentId)} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'
          GROUP BY ais.ordinal,st.station_kind,role.code) route), '[]'::json)
    ),
    'legacyRunBasisStatus', (SELECT json_build_object('basisRows',count(*),
      'approvedSheets',count(*) FILTER (WHERE ds.status='approved'),
      'completedApprovalInstances',count(*) FILTER (WHERE ai.state='completed'),
      'incompleteApprovalInstances',count(*) FILTER (WHERE ai.state IS DISTINCT FROM 'completed'))
      FROM run_pick rp JOIN payroll_run_approval_basis b ON b.payroll_run_id=rp.id
      JOIN daily_sheet ds ON ds.id=b.daily_sheet_id LEFT JOIN approval_instance ai ON ai.id=b.approval_instance_id)
  )::text
`
const readback = readonlyQuery(sql, { name: `${gap.toLowerCase()}-golden-may-readback`, config })
const data = JSON.parse(readback.result.trim()) as Record<string, unknown>
if (gap === 'G79') {
  const brackets = data.brackets as Array<{ lower: string; upper: string | null; rate: string; annualExemption: string }>
  const employeesRead = data.employees as Array<Record<string, string>>
  data.expectedVsActual = employeesRead.map((row) => {
    const annualTaxable = Math.max(Number(row.taxableBase) * 12 - Number(brackets[0]?.annualExemption ?? 0), 0)
    const expectedTax = brackets.reduce((sum, bracket) => {
      const lower = Number(bracket.lower)
      const upper = bracket.upper === null ? annualTaxable : Number(bracket.upper)
      return sum + Math.max(Math.min(annualTaxable, upper) - lower, 0) * Number(bracket.rate) / 12
    }, 0)
    const difference = expectedTax - Number(row.actualTax)
    return { alias: row.alias, taxableBase: row.taxableBase, p7SettlementAmount: row.p7SettlementAmount,
      expectedTax: expectedTax.toFixed(8), actualTax: row.actualTax, differenceJod: difference.toFixed(8),
      toleranceJod: '0.0001', matchesWithinTolerance: Math.abs(difference) <= 0.0001 }
  })
} else {
  const employeesRead = data.employees as Array<Record<string, unknown>>
  const expectedUnitRate = 450 / 27 / 12
  data.expectedVsActual = employeesRead.map((row) => {
    const seconds = Number(row.restSeconds)
    const expectedAmount = expectedUnitRate * seconds / 3600
    const actualAmount = Number(row.exactAmount)
    const difference = expectedAmount - actualAmount
    return { alias: row.alias, date: '2026-05-29', restSeconds: row.restSeconds,
      expectedUnitRate: expectedUnitRate.toFixed(9), actualUnitRate: row.unitRate,
      expectedAmount: expectedAmount.toFixed(6), actualAmount: row.exactAmount,
      differenceJod: difference.toFixed(6), toleranceJod: '0.0001', matchesWithinTolerance: Math.abs(difference) <= 0.0001 }
  })
}
const output = {
  gap,
  database: config.expectedDb,
  actor: 'scoped payroll accountant',
  runIdObserved: runId !== null,
  actionSource: process.env.TAJWAL_SKIP_ACTION === '1' ? 'earlier full-trace browser step' : 'this invocation',
  actionOutcome,
  actionError,
  sqlEvidence: path.relative(config.runDir, readback.path).split(path.sep).join('/'),
  readback: data,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data', `${gap.toLowerCase()}-golden-may.json`), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ gap, runStatus: (data.run as Record<string, unknown> | null)?.status ?? null, actionFailed: Boolean(actionError), employeeCount: Array.isArray(data.employees) ? data.employees.length : 0, approvedSheetBasis: data.approvedSheetBasis })}\n`)

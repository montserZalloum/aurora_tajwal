import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CEM05 P-2 readiness requires main DB and ports 3600/4773.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { client: string; site: string; department: string }; siteDepartment: { siteId: string; departmentId: string }
  persons: Array<{ alias: string; personId: string; jobNumber: string; socialSecurity: { enrolled: boolean; registeredWage: string }; contract: { contractId: string; hireDate: string | null; hireDateOverride?: unknown }; advances: Array<{ principal: string; installments: Array<{ due_period: string; amount: string }> }> }>
}
const { client, site, department } = world.scope
const { siteId, departmentId } = world.siteDepartment
const esc = (value: string) => value.replaceAll("'", "''")
const sqlReadback = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'client',c.name_ar,'site',s.name_ar,'siteId',s.id,
    'department',d.name_ar,'departmentId',d.id,'periodId',ap.id,'periodStatus',ap.status,
    'attendanceRecords',(SELECT count(*) FROM attendance_record ar WHERE ar.department_id=d.id AND ar.entry_date>=DATE '2026-05-01' AND ar.entry_date<DATE '2026-06-01' AND NOT ar.voided_by_reattribution),
    'dailySheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=d.id AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
    'approvedSheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=d.id AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ds.status='supervisor_signed'),
    'completedApprovalInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=d.id AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),
    'openSheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=d.id AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ds.status='open'),
    'payrollRuns',(SELECT count(*) FROM payroll_run r JOIN accounting_period x ON x.id=r.accounting_period_id WHERE x.department_id=d.id AND x.year_month='2026-05'),
    'payslips',(SELECT count(*) FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id JOIN accounting_period x ON x.id=r.accounting_period_id WHERE x.department_id=d.id AND x.year_month='2026-05'),
    'taxBrackets',(SELECT count(*) FROM income_tax_bracket itb WHERE itb.valid_from<=DATE '2026-05-31' AND (itb.valid_to IS NULL OR itb.valid_to>DATE '2026-05-01')),
    'ssWageBounds',(SELECT count(*) FROM ss_wage_bound b WHERE b.valid_from<=DATE '2026-05-31' AND (b.valid_to IS NULL OR b.valid_to>DATE '2026-05-01')),
    'ssEnrollments',(SELECT count(*) FROM person p WHERE p.id IN (SELECT person_id FROM employment_contract WHERE site_id=s.id) AND p.ss_enrolled IS TRUE),
    'hireDates',(SELECT COALESCE(json_agg(json_build_object('alias',p.master_job_number,'contractId',ec.id,'hireDate',p.hire_date::text) ORDER BY p.master_job_number),'[]'::json)
      FROM employment_contract ec JOIN person p ON p.id=ec.person_id WHERE ec.site_id=s.id AND p.id IN (${world.persons.filter(person => person.advances.length).map(person => `'${esc(person.personId)}'`).join(',')}))
  )::text FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
  LEFT JOIN accounting_period ap ON ap.department_id=d.id AND ap.year_month='2026-05'
  WHERE s.id='${esc(siteId)}' AND d.id='${esc(departmentId)}'
`, { name: 'stage3-cem05-p2-sql-readiness-preflight', config })
const sqlState = JSON.parse(sqlReadback.result.trim()) as Record<string, unknown>
if (sqlState.database !== config.expectedDb || sqlState.siteId !== siteId || sqlState.departmentId !== departmentId
  || Number(sqlState.dailySheets) !== 31 || Number(sqlState.payrollRuns) !== 0 || Number(sqlState.payslips) !== 0) {
  throw new HarnessError('DATABASE_GUARD', `CEM05 P-2 preflight scope/count guard failed: ${JSON.stringify(sqlState)}.`)
}
const advancePlans = world.persons.flatMap(person => person.advances.map(advance => ({ alias: person.alias, principal: Number(advance.principal), installments: advance.installments })))
const e9HireDates = world.persons.filter(person => person.advances.length).map(person => ({ alias: person.alias, hireDate: person.contract.hireDate, hasHireDateOverride: Boolean(person.contract.hireDateOverride) }))

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let ui: Record<string, unknown>
try {
  const page = await loginAs(context, 'U-104', config)
  await gotoScreen(page, 'P-2', {}, { config })
  let selected: unknown = null
  let selectionError: string | null = null
  try { selected = await p2.selectPeriod(page, { month: '2026-05', scope: departmentId }, { config, evidence: 'shot', evidenceKey: 'stage3-p2-cem05-readiness-may' }) }
  catch (error) { selectionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error) }
  const blockers = await p2.readBlockers(page, {}, { config }).catch(error => [{ readError: error instanceof Error ? error.message : String(error) }])
  const startEnabled = await page.getByTestId('p2-start-run').isEnabled().catch(() => false)
  const mainText = (await page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
  ui = { actor: 'U-104 / payroll accountant', selected, selectionError, startEnabled, blockers, mainText }
} finally { await closeContext(context); await browser.close() }
const report = { database: config.expectedDb, period: '2026-05', scope: { client, site, department, ...world.siteDepartment },
  sqlState, ui, e9AdvanceHolderCount: e9HireDates.length, e9HireDates,
  socialSecurityEnrolledAliases: world.persons.filter(person => person.socialSecurity.enrolled).map(person => person.alias),
  advances: { plans: advancePlans.length, principal: advancePlans.reduce((sum, row) => sum + row.principal, 0), mayDueCount: advancePlans.flatMap(row => row.installments).filter(row => row.due_period === '2026-05').length },
  sqlEvidence: sqlReadback.path }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage3-cem05-p2-preflight.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, sqlState, ui, e9AdvanceHolderCount: report.e9AdvanceHolderCount, advances: report.advances, sqlEvidence: report.sqlEvidence })}\n`)

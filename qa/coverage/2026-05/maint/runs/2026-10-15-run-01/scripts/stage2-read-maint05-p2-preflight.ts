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
if (config.expectedDb !== 'tajwal_qa_maint05_202605' || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 P-2 readiness requires the guarded working DB and API/app ports 3640/4813.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world2.json'), 'utf8')) as {
  scope: { legalEntity: { id: string; nameAr: string }; client: { id: string; nameAr: string }; site: { id: string; nameAr: string }; department: { id: string; nameAr: string } }
  persons: Array<{ alias: string; id: string; jobNumber: string; hireDate: string }>
}
const tax = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-maint05-tax-workaround.json'), 'utf8')) as {
  database: string; label: string; inserted_brackets_readback: Array<Record<string, unknown>>
}
const compliance = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-e2-ss-hire-readback.json'), 'utf8')) as {
  database: string; people: Array<{ alias: string; saved: string; status: string }>
  socialSecurity: Array<{ alias: string; enrolled: boolean; enrolledFrom: string | null; registeredWage?: number }>
  p8WageBound: { readback: Record<string, unknown> }
}
const advances = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-e9-advances.json'), 'utf8')) as {
  database: string; batch: { id: string; as_of: string; status: string }; advance_plans: Array<{ alias: string; source_ref: string; installments: Array<{ due_period: string; amount: string; state: string }> }>
}
if (tax.database !== config.expectedDb || compliance.database !== config.expectedDb || advances.database !== config.expectedDb
  || tax.inserted_brackets_readback.length !== 6 || compliance.people.length !== 42 || compliance.socialSecurity.filter(row => row.enrolled).length !== 39
  || advances.batch.status !== 'posted') {
  throw new HarnessError('CONFIGURATION', 'P-2 prerequisite artifacts are incomplete or from a different database.')
}
const ids = world.persons.map(person => `'${person.id.replaceAll("'", "''")}'`).join(',')
const dept = world.scope.department.id.replaceAll("'", "''")
const client = world.scope.client.id.replaceAll("'", "''")
const site = world.scope.site.id.replaceAll("'", "''")
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const expectedHires = new Map(compliance.people.map(row => [row.alias, row.saved]))
const aliasById = new Map(world.persons.map(person => [person.id, person.alias]))
const sql = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),'client',c.name_ar,'site',s.name_ar,'department',d.name_ar,
    'periodId',ap.id,'periodStatus',ap.status,
    'persons',(SELECT count(*)::int FROM person WHERE id IN (${ids}) AND archived_at IS NULL),
    'contracts',(SELECT count(*)::int FROM employment_contract WHERE person_id IN (${ids}) AND status='active'),
    'attendanceRecords',(SELECT count(*)::int FROM attendance_record ar WHERE ar.department_id=d.id
      AND ar.entry_date>=DATE '2026-05-01' AND ar.entry_date<DATE '2026-06-01' AND NOT ar.voided_by_reattribution),
    'dailySheets',(SELECT count(*)::int FROM daily_sheet ds WHERE ds.department_id=d.id
      AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
    'completedApprovalInstances',(SELECT count(*)::int FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
      WHERE ds.department_id=d.id AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),
    'openSheets',COALESCE((SELECT json_agg(json_build_object('date',ds.sheet_date::text,'status',ds.status,'instanceState',ai.state)
      ORDER BY ds.sheet_date) FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
      WHERE ds.department_id=d.id AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ds.status='open'),'[]'::json),
    'payrollRuns',(SELECT count(*)::int FROM payroll_run r JOIN accounting_period x ON x.id=r.accounting_period_id
      WHERE x.department_id=d.id AND x.year_month='2026-05'),
    'payslips',(SELECT count(*)::int FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id JOIN accounting_period x ON x.id=r.accounting_period_id
      WHERE x.department_id=d.id AND x.year_month='2026-05'),
    'taxBrackets',COALESCE((SELECT json_agg(json_build_object('id',itb.id,'validFrom',itb.valid_from::text,'validTo',itb.valid_to::text,
      'sequence',itb.sequence,'lower',itb.lower::text,'upper',itb.upper::text,'rate',itb.rate::text,'annualExemption',itb.annual_exemption::text,
      'source',itb.source,'confirmed',itb.confirmed)
      ORDER BY itb.sequence) FROM income_tax_bracket itb WHERE itb.legal_entity_id='${world.scope.legalEntity.id}' AND itb.valid_from<=DATE '2026-05-31'
      AND (itb.valid_to IS NULL OR itb.valid_to>DATE '2026-05-01')),'[]'::json),
    'ssWageBounds',COALESCE((SELECT json_agg(json_build_object('validFrom',b.valid_from::text,'validTo',b.valid_to::text,'ceiling',b.ceiling::text,
      'floor',b.floor::text,'employeeRate',b.employee_rate::text,'employerRate',b.employer_rate::text,'source',b.source,'confirmed',b.confirmed)
      ORDER BY b.valid_from) FROM ss_wage_bound b WHERE b.legal_entity_id='${world.scope.legalEntity.id}' AND b.valid_from<=DATE '2026-05-31' AND (b.valid_to IS NULL OR b.valid_to>DATE '2026-05-01')),'[]'::json),
    'people',COALESCE((SELECT json_agg(json_build_object('alias',p.master_job_number,'jobNumber',p.master_job_number,'hireDate',p.hire_date::text,
      'ssEnrolled',p.ss_enrolled,'registeredWage',p.ss_registered_wage::text,'ssEnrolledFrom',p.ss_enrolled_from::text) ORDER BY p.master_job_number)
      FROM person p WHERE p.id IN (${ids}) AND p.archived_at IS NULL),'[]'::json),
    'advanceCount',(SELECT count(*)::int FROM advance a WHERE a.person_id IN (${ids})),
    'postedAdvancePlans',(SELECT count(*)::int FROM opening_balance_plan p WHERE p.person_id IN (${ids}) AND p.kind='advance_plan' AND p.status='posted'),
    'mayAdvanceInstallments',(SELECT count(*)::int FROM opening_balance_installment oi JOIN opening_balance_plan p ON p.id=oi.plan_id
      WHERE p.person_id IN (${ids}) AND p.kind='advance_plan' AND oi.due_period='2026-05' AND oi.state='scheduled'),
    'mayAdvanceRecovery',(SELECT COALESCE(sum(oi.amount),0)::text FROM opening_balance_installment oi JOIN opening_balance_plan p ON p.id=oi.plan_id
      WHERE p.person_id IN (${ids}) AND p.kind='advance_plan' AND oi.due_period='2026-05' AND oi.state='scheduled'),
    'mayAdvanceByPerson',COALESCE((SELECT json_agg(json_build_object('alias',p.master_job_number,'amount',oi.amount::text,'state',oi.state,'planId',pl.id)
      ORDER BY p.master_job_number,oi.amount) FROM opening_balance_installment oi JOIN opening_balance_plan pl ON pl.id=oi.plan_id
      JOIN person p ON p.id=pl.person_id WHERE p.id IN (${ids}) AND pl.kind='advance_plan' AND oi.due_period='2026-05' AND oi.state='scheduled'),'[]'::json)
  )::text
  FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
  LEFT JOIN accounting_period ap ON ap.department_id=d.id AND ap.year_month='2026-05'
  WHERE c.id='${client}' AND s.id='${site}' AND d.id='${dept}'
`, { name: 'stage2-maint05-p2-prerequisites-sql-readback', config })
const sqlState = JSON.parse(sql.result.trim()) as Record<string, any>
const dbPeople = sqlState.people as Array<{ alias: string; jobNumber: string; hireDate: string; ssEnrolled: boolean; registeredWage: string | null; ssEnrolledFrom: string | null }>
const hireMismatches = world.persons.filter(person => expectedHires.get(person.alias) !== person.hireDate
  || dbPeople.find(row => row.alias === person.jobNumber)?.hireDate !== expectedHires.get(person.alias))
  .map(person => ({ alias: person.alias, snapshotHireDate: person.hireDate, expected: expectedHires.get(person.alias), db: dbPeople.find(row => row.alias === person.jobNumber) ?? null }))
const ssExpected = new Map(compliance.socialSecurity.map(row => [row.alias, row]))
const ssMismatches = world.persons.flatMap(person => {
  const expected = ssExpected.get(person.alias)
  const actual = dbPeople.find(row => row.alias === person.jobNumber)
  return !expected || !actual || actual.ssEnrolled !== expected.enrolled || (expected.enrolled && Number(actual.registeredWage) !== Number(expected.registeredWage))
    ? [{ alias: person.alias, expected, actual: actual ?? null }] : []
})
const activeBounds = sqlState.ssWageBounds as Array<Record<string, any>>
const taxRows = sqlState.taxBrackets as Array<Record<string, any>>
const expectedMayInstallments = advances.advance_plans.flatMap(plan => plan.installments.filter(row => row.due_period === '2026-05'))
const expectedAdvanceCents = expectedMayInstallments.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0)
const prerequisitesValid = sqlState.database === config.expectedDb && sqlState.client === world.scope.client.nameAr && sqlState.site === world.scope.site.nameAr
  && sqlState.department === world.scope.department.nameAr && sqlState.persons === 42 && sqlState.contracts === 42
  && sqlState.dailySheets === 31 && sqlState.completedApprovalInstances === 29 && (sqlState.openSheets as unknown[]).length === 2
  && sqlState.payrollRuns === 0 && sqlState.payslips === 0 && taxRows.length === 6 && activeBounds.length === 1
  && activeBounds[0]?.validFrom === '2026-01-01' && activeBounds[0]?.ceiling === '3733.0000'
  && dbPeople.filter(row => row.ssEnrolled).length === 39 && dbPeople.length === 42
  && sqlState.advanceCount === 41 && sqlState.postedAdvancePlans === 41 && sqlState.mayAdvanceInstallments === 41
  && Math.round(Number(sqlState.mayAdvanceRecovery) * 100) === expectedAdvanceCents && expectedAdvanceCents === 495000
  && !hireMismatches.length && !ssMismatches.length
if (!prerequisitesValid) throw new HarnessError('DATABASE_GUARD', `P-2 prerequisites differ from the once-only readback plan: ${JSON.stringify({ sqlState, hireMismatches, ssMismatches, expectedAdvanceCents })}.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-MAINT05-PAYROLL' })
let ui: Record<string, unknown>
try {
  const page = await loginAs(context, 'QA-MAINT05-PAYROLL', config)
  await gotoScreen(page, 'P-2', {}, { config })
  const selected = await p2.selectPeriod(page, { month: '2026-05', scope: world.scope.department.id }, {
    config, evidence: 'shot', evidenceKey: 'stage2-p2-maint05-readiness-may',
  })
  const blockers = await p2.readBlockers(page, {}, { config })
  const startEnabled = await page.getByTestId('p2-start-run').isEnabled()
  const mainText = (await page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
  ui = { actor: 'QA-MAINT05-PAYROLL / scoped payroll accountant', selected, startEnabled, blockers, mainText }
} finally { await closeContext(context); await browser.close() }
const report = { database: config.expectedDb, period: '2026-05', scope: world.scope, prerequisitesValid, sqlState,
  readinessInputs: { taxLabel: tax.label, effectiveMayBracketCount: taxRows.length,
    p8Bound: activeBounds[0], hires: dbPeople.map(row => ({ alias: aliasById.get(world.persons.find(person => person.jobNumber === row.jobNumber)?.id ?? '') ?? row.alias,
      jobNumber: row.jobNumber, hireDate: row.hireDate })), hireMismatches,
    ssEnrolledCount: dbPeople.filter(row => row.ssEnrolled).length, ssMismatches,
    advances: { openingBatch: advances.batch, expectedMayInstallments: expectedMayInstallments.length,
      readbackMayInstallments: sqlState.mayAdvanceInstallments, expectedMayRecovery: (expectedAdvanceCents / 100).toFixed(2),
      readbackMayRecovery: sqlState.mayAdvanceRecovery, byPerson: sqlState.mayAdvanceByPerson } },
  sheets: { total: sqlState.dailySheets, completed: sqlState.completedApprovalInstances, open: sqlState.openSheets,
    convention: '29 sheets have completed the client chain; May 1 and 2 remain open because of the two source 24-hour spans.' },
  ui, source: 'One P-2 readiness UI read plus one aggregate prerequisite SQL read; no payroll action issued.', sqlEvidence: sql.path }
const outputPath = path.join(runDir, 'data/stage2-maint05-p2-preflight.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, prerequisitesValid, ui, sheets: report.sheets,
  taxBrackets: taxRows.length, ssEnrolled: dbPeople.filter(row => row.ssEnrolled).length,
  mayAdvanceInstallments: sqlState.mayAdvanceInstallments, mayAdvanceRecovery: sqlState.mayAdvanceRecovery, sqlEvidence: sql.path })}\n`)

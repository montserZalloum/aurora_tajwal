import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { saveShot } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp' || config.apiPort !== 3761 || config.appPort !== 4961) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 P-2 readiness requires the guarded working DB and API/app ports 3630/4803.')
}
const runDir = config.runDir
const sourceDir = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(sourceDir, 'system/world.json'), 'utf8')) as {
  scope: { client: { id: string; nameAr: string }; site: { id: string; nameAr: string }; department: { id: string; nameAr: string } }
  persons: Array<{ alias: string; id: string; jobNumber: string }>
}
const { client, site, department } = world.scope
const esc = (value: string) => value.replaceAll("'", "''")
const ids = world.persons.map(person => `'${esc(person.id)}'`).join(',')
const tax = JSON.parse(readFileSync(path.join(sourceDir, 'data/workaround-tax-brackets.json'), 'utf8')) as Record<string, any>
const bounds = JSON.parse(readFileSync(path.join(sourceDir, 'data/stage1-p8-ss-wage-bound.json'), 'utf8')) as { readback: Record<string, any> }
const hires = JSON.parse(readFileSync(path.join(sourceDir, 'data/stage1-e2-hire-dates.json'), 'utf8')) as { succeeded: string[]; results: Array<Record<string, any>> }
const opening = JSON.parse(readFileSync(path.join(sourceDir, 'data/stage1-gold05-leave-readback.json'), 'utf8')) as {
  e9: { batch: { id: string; status: string; asOf: string }; plans: Array<Record<string, any>> }
  moneyInputs: Record<string, number>
}
const batchId = esc(opening.e9.batch.id)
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
    'payrollRuns',(SELECT count(*)::int FROM payroll_run r JOIN accounting_period x ON x.id=r.accounting_period_id
      WHERE x.department_id=d.id AND x.year_month='2026-05'),
    'payslips',(SELECT count(*)::int FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id JOIN accounting_period x ON x.id=r.accounting_period_id
      WHERE x.department_id=d.id AND x.year_month='2026-05'),
    'taxBrackets',(SELECT count(*)::int FROM income_tax_bracket itb WHERE itb.valid_from<=DATE '2026-05-31'
      AND (itb.valid_to IS NULL OR itb.valid_to>DATE '2026-05-01')),
    'ssWageBounds',(SELECT count(*)::int FROM ss_wage_bound b WHERE b.valid_from<=DATE '2026-05-31'
      AND (b.valid_to IS NULL OR b.valid_to>DATE '2026-05-01')),
    'hireDates',COALESCE((SELECT json_agg(json_build_object('jobNumber',master_job_number,'hireDate',hire_date::text) ORDER BY master_job_number)
      FROM person WHERE id IN (${ids}) AND archived_at IS NULL),'[]'::json),
    'openingBatch',(SELECT json_build_object('id',b.id,'status',b.status,'asOf',b.as_of_date::text) FROM opening_balance_batch b WHERE b.id='${batchId}'),
    'openingPlans',(SELECT count(*)::int FROM opening_balance_plan p WHERE p.batch_id='${batchId}' AND p.status='posted'),
    'advanceCount',(SELECT count(*)::int FROM advance a WHERE a.person_id IN (${ids})),
    'advancePlans',(SELECT count(*)::int FROM opening_balance_plan p WHERE p.kind='advance_plan' AND p.status='posted'),
    'mayAdvanceInstallments',(SELECT count(*)::int FROM opening_balance_installment oi JOIN opening_balance_plan p ON p.id=oi.plan_id
      WHERE p.kind='advance_plan' AND oi.due_period='2026-05' AND oi.state='scheduled'),
    'mayAdvanceRecovery',(SELECT COALESCE(sum(oi.amount),0)::text FROM opening_balance_installment oi JOIN opening_balance_plan p ON p.id=oi.plan_id
      WHERE p.kind='advance_plan' AND oi.due_period='2026-05' AND oi.state='scheduled')
  )::text
  FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
  LEFT JOIN accounting_period ap ON ap.department_id=d.id AND ap.year_month='2026-05'
  WHERE c.id='${esc(client.id)}' AND s.id='${esc(site.id)}' AND d.id='${esc(department.id)}'
`, { name: 'stage2-gold05-p2-readiness-sql', config })
const sqlState = JSON.parse(sql.result.trim()) as Record<string, any>
const actualHires = new Map((sqlState.hireDates as Array<{ jobNumber: string; hireDate: string }>).map(row => [row.jobNumber, row.hireDate]))
const hireMismatches = world.persons.filter(person => actualHires.get(person.jobNumber)
  !== (Number(person.jobNumber) <= 90011 ? '2026-01-01' : '2026-05-01')).map(person => ({ alias: person.alias,
    jobNumber: person.jobNumber, actual: actualHires.get(person.jobNumber), expected: Number(person.jobNumber) <= 90011 ? '2026-01-01' : '2026-05-01' }))
if (sqlState.database !== config.expectedDb || sqlState.client !== client.nameAr || sqlState.site !== site.nameAr || sqlState.department !== department.nameAr
  || sqlState.persons !== 14 || sqlState.contracts !== 14 || sqlState.dailySheets !== 31 || sqlState.completedApprovalInstances !== 31
  || sqlState.payrollRuns !== 0 || sqlState.payslips !== 0 || sqlState.taxBrackets !== 6 || sqlState.ssWageBounds !== 1
  || sqlState.openingBatch?.id !== opening.e9.batch.id || sqlState.openingBatch?.status !== 'posted'
  || sqlState.advanceCount !== 0 || sqlState.advancePlans !== 0 || sqlState.mayAdvanceInstallments !== 0
  || Number(sqlState.mayAdvanceRecovery) !== 0 || opening.e9.plans.some(plan => plan.kind === 'advance_plan')
  || opening.moneyInputs?.advancePlans !== 0 || hireMismatches.length) {
  throw new HarnessError('DATABASE_GUARD', `GOLD05 P-2 preflight scope/readiness input mismatch: ${JSON.stringify({ sqlState, hireMismatches })}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GOLD05-PAYROLL' })
let ui: Record<string, unknown>
try {
  const page = await loginAs(context, 'QA-GOLD05-PAYROLL', config)
  await gotoScreen(page, 'P-2', {}, { config })
  const selected = await p2.selectPeriod(page, { month: '2026-05', scope: department.id }, { config })
  const blockers = await p2.readBlockers(page, {}, { config })
  const startEnabled = await page.getByTestId('p2-start-run').isEnabled()
  const mainText = (await page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
  await saveShot(page, 'D01', 'stage2-p2-gold05-readiness-may')
  ui = { actor: 'QA-GOLD05-PAYROLL / scoped payroll accountant', selected, startEnabled, blockers, mainText }
} finally {
  await closeContext(context)
  await browser.close()
}
const report = { database: config.expectedDb, period: '2026-05', scope: { client, site, department }, sqlState, ui,
  readinessInputs: { tax: { label: tax.label, database: tax.database, effectiveMayBracketCount: (tax.inserted_brackets_readback as unknown[] | undefined)?.length ?? null },
    p8: bounds.readback, hireDates: hires.results.map(row => ({ alias: row.alias, requested: row.requested, after: row.after, saved: row.saved })),
    advances: { openingBatch: opening.e9.batch, openingPlanCount: opening.e9.plans.length,
      advancePlansInE9: opening.e9.plans.filter(plan => plan.kind === 'advance_plan'), advanceCount: sqlState.advanceCount,
      postedAdvancePlans: sqlState.advancePlans, mayAdvanceInstallments: sqlState.mayAdvanceInstallments,
      mayAdvanceRecovery: sqlState.mayAdvanceRecovery } },
  source: 'One May P-2 readiness UI read by scoped payroll plus one aggregate SQL readback for tax, P-8, hire dates, sheets and advances.', sqlEvidence: sql.path }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gold05-p2-preflight.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, period: report.period, sqlState, ui, readinessInputs: report.readinessInputs, sqlEvidence: sql.path })}\n`)
if (ui.startEnabled !== true) throw new HarnessError('DATABASE', `P-2 was not startable after the single readiness read; stop here without changes: ${JSON.stringify(ui)}.`)

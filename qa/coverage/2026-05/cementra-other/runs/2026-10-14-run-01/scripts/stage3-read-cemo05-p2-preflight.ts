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
if (config.expectedDb !== 'tajwal_qa_cemo05_202605' || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new HarnessError('CONFIGURATION', 'CEMO05 P-2 readiness requires the guarded working DB and API/app ports 3610/4783.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { client: { id: string; name: string }; site: { id: string; name: string }; department: { id: string; name: string } }
  persons: Array<{ alias: string; id: string; jobNumber: string }>
}
const { client, site, department } = world.scope
const esc = (value: string) => value.replaceAll("'", "''")
const ids = world.persons.map(person => `'${esc(person.id)}'`).join(',')
const tax = JSON.parse(readFileSync(path.join(runDir, 'data/workaround-tax-brackets.json'), 'utf8')) as Record<string, unknown>
const bounds = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-p8-ss-wage-bound.json'), 'utf8')) as { readback: Record<string, unknown> }
const hires = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-e2-hire-dates.json'), 'utf8')) as { succeeded: string[]; results: Array<Record<string, unknown>> }
const advances = JSON.parse(readFileSync(path.join(runDir, 'data/stage1-e9-cemo05-advances.json'), 'utf8')) as {
  batch: { id: string; status: string; as_of: string }; advance_plans: Array<Record<string, any>>; hire_date_plans: Array<Record<string, unknown>>
}
const sql = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),'client',c.name_ar,'site',s.name_ar,'department',d.name_ar,
    'periodId',ap.id,'periodStatus',ap.status,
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
    'advanceBatch',(SELECT json_build_object('id',b.id,'status',b.status,'asOf',b.as_of_date::text) FROM opening_balance_batch b
      WHERE b.id='${esc(advances.batch.id)}'),
    'advancePlans',(SELECT count(*)::int FROM opening_balance_plan p WHERE p.batch_id='${esc(advances.batch.id)}'
      AND p.kind='advance_plan' AND p.status='posted'),
    'mayAdvanceInstallments',(SELECT count(*)::int FROM opening_balance_installment oi JOIN opening_balance_plan p ON p.id=oi.plan_id
      WHERE p.batch_id='${esc(advances.batch.id)}' AND p.kind='advance_plan' AND oi.due_period='2026-05' AND oi.state='scheduled'),
    'mayAdvanceRecovery',(SELECT COALESCE(sum(oi.amount),0)::text FROM opening_balance_installment oi JOIN opening_balance_plan p ON p.id=oi.plan_id
      WHERE p.batch_id='${esc(advances.batch.id)}' AND p.kind='advance_plan' AND oi.due_period='2026-05' AND oi.state='scheduled')
  )::text
  FROM department d JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id
  LEFT JOIN accounting_period ap ON ap.department_id=d.id AND ap.year_month='2026-05'
  WHERE c.id='${esc(client.id)}' AND s.id='${esc(site.id)}' AND d.id='${esc(department.id)}'
`, { name: 'stage3-cemo05-p2-readiness-sql', config })
const sqlState = JSON.parse(sql.result.trim()) as Record<string, any>
if (sqlState.database !== config.expectedDb || sqlState.client !== client.name || sqlState.site !== site.name || sqlState.department !== department.name
  || sqlState.dailySheets !== 31 || sqlState.completedApprovalInstances !== 31 || sqlState.payrollRuns !== 0 || sqlState.payslips !== 0) {
  throw new HarnessError('DATABASE_GUARD', `CEMO05 P-2 preflight scope/count mismatch: ${JSON.stringify(sqlState)}.`)
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-CEMO05-PAYROLL' })
let ui: Record<string, unknown>
try {
  const page = await loginAs(context, 'QA-CEMO05-PAYROLL', config)
  await gotoScreen(page, 'P-2', {}, { config })
  const selected = await p2.selectPeriod(page, { month: '2026-05', scope: department.id }, { config, evidence: 'shot', evidenceKey: 'stage3-p2-cemo05-readiness-may' })
  const blockers = await p2.readBlockers(page, {}, { config })
  const startEnabled = await page.getByTestId('p2-start-run').isEnabled()
  const mainText = (await page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
  ui = { actor: 'QA-CEMO05-PAYROLL / scoped payroll accountant', selected, startEnabled, blockers, mainText }
} finally {
  await closeContext(context)
  await browser.close()
}
const report = { database: config.expectedDb, period: '2026-05', scope: { client, site, department }, sqlState, ui,
  readinessInputs: { tax: { label: tax.label, database: tax.database, effectiveMayBracketCount: (tax.inserted_brackets_readback as unknown[] | undefined)?.length ?? null },
    p8: bounds.readback, hireDates: hires.results.map(row => ({ alias: row.alias, requested: row.requested, after: row.after, saved: row.saved })),
    advances: { batch: advances.batch, planCount: advances.advance_plans.length,
      MayScheduledRecovery: advances.advance_plans.reduce((sum, plan) => sum + (plan.installments as Array<{ due_period: string; amount: string }>).filter(i => i.due_period === '2026-05').reduce((n, i) => n + Number(i.amount), 0), 0),
      plans: advances.advance_plans } },
  source: 'One May P-2 readiness UI read by the scoped payroll account plus one aggregate SQL readback; includes P-8, E-2 and E-9 state.', sqlEvidence: sql.path }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage3-cemo05-p2-preflight.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, period: report.period, sqlState, ui, readinessInputs: report.readinessInputs, sqlEvidence: sql.path })}\n`)

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gold05_202605' || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 pre-P-2 P-7 attempt requires the guarded DB and API/app ports 3630/4803.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  persons: Array<{ id: string; alias: string; jobNumber: string }>
}
const categoryState = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-p7-categories.json'), 'utf8')) as {
  database: string; valid: boolean; categories: Array<{ key: string; nameAr: string; sign: number; use: string }>
}
const expectedCategories = new Set(['salary_difference', 'manual_deduction', 'gross_override'])
if (categoryState.database !== config.expectedDb || categoryState.valid !== true
  || ![...expectedCategories].every(key => categoryState.categories.some(row => row.key === key))) {
  throw new HarnessError('CONFIGURATION', 'Pre-P-2 P-7 attempt requires the three A-6 category readbacks.')
}
const byAlias = new Map(world.persons.map(person => [person.alias, person]))
const categoryByKey = new Map(categoryState.categories.map(category => [category.key, category]))
const requested = [
  { alias: 'D05', sourceCell: 'BD', magnitude: '64.17', sign: 1 as const, categoryKey: 'salary_difference', purpose: 'salary difference' },
  { alias: 'D08', sourceCell: 'BD', magnitude: '5.19', sign: 1 as const, categoryKey: 'salary_difference', purpose: 'salary difference' },
  { alias: 'D09', sourceCell: 'BD', magnitude: '4.92', sign: 1 as const, categoryKey: 'salary_difference', purpose: 'salary difference' },
  { alias: 'D04', sourceCell: 'BM30', magnitude: '96.98', sign: -1 as const, categoryKey: 'manual_deduction', purpose: 'manual deduction' },
  { alias: 'D14', sourceCell: 'BI40', magnitude: '274.78', sign: 1 as const, categoryKey: 'gross_override', purpose: 'positive gross override' },
].map(item => {
  const person = byAlias.get(item.alias)
  const category = categoryByKey.get(item.categoryKey)
  if (!person || !category || Number(category.sign) !== item.sign) throw new HarnessError('CONFIGURATION', `GOLD05 P-7 input lookup failed for ${item.alias}.`)
  return { ...item, personId: person.id, jobNumber: person.jobNumber, categoryLabel: category.nameAr,
    signedAmount: `${item.sign < 0 ? '-' : '+'}${item.magnitude}`,
    reason: `GOLD05 May 2026 ${item.sourceCell} — workbook manual input; client voucher/reason remains pending` }
})
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const ids = requested.map(row => q(row.personId)).join(',')
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'mayPeriods',(SELECT count(*)::int FROM accounting_period WHERE year_month='2026-05'),
    'mayPayrollRuns',(SELECT count(*)::int FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-05'),
    'mayPayslips',(SELECT count(*)::int FROM payslip WHERE period_ref='2026-05'),
    'mayComponents',(SELECT count(*)::int FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id
      WHERE ps.period_ref='2026-05' AND pl.line_type='settlement_component'),
    'postedAdvancePlans',(SELECT count(*)::int FROM opening_balance_plan WHERE kind='advance_plan' AND status='posted'),
    'targetPersonLines',(SELECT count(*)::int FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id
      WHERE ps.person_id IN (${ids}) AND ps.period_ref='2026-05' AND pl.line_type='settlement_component'))::text
`, { name: 'stage2-gold05-p7-before-p2-preflight', config })
const before = JSON.parse(beforeRaw.result.trim()) as Record<string, any>
if (before.database !== config.expectedDb || before.mayPayrollRuns !== 0 || before.mayPayslips !== 0
  || before.mayComponents !== 0 || before.targetPersonLines !== 0) {
  throw new HarnessError('CONFIGURATION', `GOLD05 P-7 pre-P-2 path did not start from the approved-sheet snapshot: ${JSON.stringify(before)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GOLD05-PAYROLL' })
const entered: Array<Record<string, unknown>> = []
let failure: Record<string, unknown> | null = null
let screenOffer: Record<string, unknown> | null = null
try {
  const page = await loginAs(context, 'QA-GOLD05-PAYROLL', config)
  for (const [index, item] of requested.entries()) {
    try {
      const category = categoryByKey.get(item.categoryKey)!
      const result = await p7.addComponent(page, { personSearch: item.jobNumber, categoryLabel: category.nameAr,
        sign: item.sign, amount: item.magnitude, targetPeriod: '2026-05', reason: item.reason }, index === 0
        ? { config, evidence: 'shot', evidenceKey: 'stage2-p7-gold05-pre-p2-first-attempt' } : { config }) as {
          status?: number; id?: string; targetPeriod?: string; sign?: number; approvalStatus?: string
        }
      entered.push({ ...item, categoryLabel: category.nameAr, lineId: result.id, status: result.status,
        targetPeriod: result.targetPeriod, approvalStatus: result.approvalStatus, actor: 'QA-GOLD05-PAYROLL / scoped payroll accountant' })
    } catch (error) {
      const errorObject = error as { name?: unknown; message?: unknown; kind?: unknown; status?: unknown; payload?: unknown }
      const bodyText = await page.locator('body').innerText().catch(() => '')
      screenOffer = { pageText: bodyText.slice(-6000), categoryLabels: categoryState.categories.map(row => row.nameAr),
        targetMonthVisible: bodyText.includes('2026-05'), currentSlipHint: /قسيمة|مسير|احتساب/i.test(bodyText) }
      await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p7-gold05-pre-p2-attempt.png'), fullPage: true }).catch(() => undefined)
      failure = { alias: item.alias, errorName: typeof errorObject.name === 'string' ? errorObject.name : 'Error',
        errorKind: typeof errorObject.kind === 'string' ? errorObject.kind : null,
        message: typeof errorObject.message === 'string' ? errorObject.message : String(error),
        status: typeof errorObject.status === 'number' ? errorObject.status : null, payload: errorObject.payload ?? null,
        screenOffer, screenshot: 'screenshots/stage2-p7-gold05-pre-p2-attempt.png' }
      break
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const enteredIds = entered.map(row => q(String(row.lineId))).join(',')
const readbackRaw = entered.length ? readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('lineId',pl.id,'payslipId',ps.id,'personId',p.id,
    'jobNumber',p.master_job_number,'period',ps.period_ref,'lineType',pl.line_type,'amount',pl.amount::text,
    'exactAmount',pl.exact_amount::text,'category',sc.name_ar,'categorySign',sc.sign,'status',pl.adjustment_status,
    'request',pl.adjustment_request,'proposedBy',proposer.login)
    ORDER BY p.master_job_number),'[]'::json)::text
  FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person p ON p.id=ps.person_id
    LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
    LEFT JOIN user_account proposer ON proposer.id=pl.adjustment_proposed_by
  WHERE pl.id IN (${enteredIds}) AND pl.line_type='settlement_component'
`, { name: 'stage2-gold05-p7-pre-p2-readback', config }) : null
const readback = readbackRaw ? JSON.parse(readbackRaw.result.trim()) as Array<Record<string, any>> : []
if (entered.length && readback.length !== entered.length) throw new HarnessError('DATABASE', `GOLD05 pre-P-2 P-7 readback mismatch: ${readback.length}/${entered.length}.`)
const report = { database: config.expectedDb, actor: 'QA-GOLD05-PAYROLL / scoped payroll accountant',
  path: 'P-7 → تسوية جديدة → signed settlement component', requested, before, entered, readback,
  failure, screenOffer, p7RequiresComputedSlip: entered.length === 0 && Boolean(failure)
    && /payslip|payslip_id|قسيمة|مسير|target period|period/i.test(`${JSON.stringify(failure)} ${JSON.stringify(screenOffer)}`),
  remaining: requested.filter(item => !entered.some(row => row.alias === item.alias)),
  sqlEvidence: [beforeRaw.path, ...(readbackRaw ? [readbackRaw.path] : [])] }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gold05-p7-pre-p2-attempt.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, requested: requested.length, entered: entered.length,
  remaining: report.remaining.length, p7RequiresComputedSlip: report.p7RequiresComputedSlip, failure, validReadback: !entered.length || readback.length === entered.length })}\n`)

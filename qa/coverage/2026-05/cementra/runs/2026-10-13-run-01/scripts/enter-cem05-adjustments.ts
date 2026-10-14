import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type RegisteredPerson = { alias: string; jobNumber: string; personId: string }
const db = 'tajwal_qa_cem05_202605'
const config = loadConfig(); assertGuardedDatabase(config)
if (config.expectedDb !== db || config.apiPort !== 3600 || config.appPort !== 4773) throw new Error('P-7 CEM05 adjustments require the guarded May DB on 3600/4773.')
const runDir = config.runDir
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const people = new Map(registered.map((person) => [person.alias, person]))
const requested = [
  ['M24', '24.17', 1, 'BE51'], ['M30', '21.75', 1, 'BE57'], ['M32', '12.08', 1, 'BE59'], ['M39', '9.00', 1, 'BE66'],
  ['M44', '24.17', 1, 'BE71'], ['M46', '21.75', 1, 'BE73'], ['M51', '11.27', 1, 'BE78'], ['M52', '12.08', 1, 'BE79'],
  ['M55', '12.08', 1, 'BE82'], ['M57', '40.00', -1, 'BE84'],
] as const
const inputs = requested.map(([alias, amount, sign, sourceCell]) => {
  const person = people.get(alias)
  if (!person?.jobNumber || !person.personId) throw new Error(`P-7 missing CEM05 registered person ${alias}.`)
  return { alias, amount, sign, sourceCell, jobNumber: person.jobNumber, personId: person.personId, signedAmount: `${sign < 0 ? '-' : '+'}${amount}` }
})
const sql = (value: string) => `'${value.replaceAll("'", "''")}'`
const personNumbers = inputs.map((item) => sql(item.jobNumber)).join(',')
const before = JSON.parse(readonlyQuery(`SELECT json_build_object('mayPeriods',(SELECT count(*) FROM accounting_period WHERE year_month='2026-05'),'mayPayrollRuns',(SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-05'),'mayPayslips',(SELECT count(*) FROM payslip p WHERE p.period_ref='2026-05'),'mayComponents',(SELECT count(*) FROM payslip_line pl JOIN payslip p ON p.id=pl.payslip_id WHERE p.period_ref='2026-05' AND pl.line_type='settlement_component'),'categories',(SELECT COALESCE(json_agg(json_build_object('name',name_ar,'sign',sign) ORDER BY name_ar),'[]'::json) FROM settlement_category WHERE archived_at IS NULL))::text`, { name: 'cem05-p7-adjustment-preflight', config }).result.trim()) as { mayPeriods: number; mayPayrollRuns: number; mayPayslips: number; mayComponents: number; categories: Array<{ name: string; sign: number }> }
if (registered.length !== 60) throw new Error(`P-7 CEM05 preflight expected 60 people; got ${registered.length}.`)
const categoryForSign = (sign: number) => before.categories.find((category) => Number(category.sign) === sign)?.name
if (inputs.some((item) => !categoryForSign(item.sign))) throw new Error(`P-7 CEM05 is missing an A-6 settlement category for a requested sign: ${JSON.stringify(before.categories)}.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
const entered: Array<Record<string, unknown>> = []
let failure: { name: string; message: string; status?: number; payload?: unknown; pageText?: string } | null = null
let screenOffer: { categories: string[]; targetPeriods: string[]; noCategoryHint: boolean } | null = null
try {
  const page = await loginAs(context, 'U-104', config)
  for (const [index, item] of inputs.entries()) {
    try {
      const categoryLabel = categoryForSign(item.sign)!
      const result = await p7.addComponent(page, {
        personSearch: item.jobNumber, categoryLabel, sign: item.sign,
        amount: item.amount, targetPeriod: '2026-05',
        reason: 'فروقات — workbook SALARY BE (Cementra May 2026 coverage)',
      }, { config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage1-p7-cem05-first-adjustment' } : {}) }) as { status?: number; id?: string; targetPeriod?: string; sign?: number }
      entered.push({ ...item, category: categoryLabel, targetPeriod: result.targetPeriod ?? '2026-05', lineId: result.id, status: result.status })
    } catch (error) {
      const asRecord = error as { name?: unknown; message?: unknown; status?: unknown; payload?: unknown }
      const pageText = await page.locator('body').innerText().catch(() => '')
      screenOffer = {
        categories: before.categories.map((category) => category.name),
        targetPeriods: [...new Set(pageText.match(/2026-(?:0[1-9]|1[0-2])/g) ?? [])].filter((month) => month >= '2026-08' && month <= '2026-10'),
        noCategoryHint: pageText.includes('لا فئات'),
      }
      await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p7-cem05-adjustment-attempt.png'), fullPage: true }).catch(() => undefined)
      failure = {
        name: typeof asRecord.name === 'string' ? asRecord.name : 'Error', message: typeof asRecord.message === 'string' ? asRecord.message : String(error),
        ...(typeof asRecord.status === 'number' ? { status: asRecord.status } : {}), ...(asRecord.payload !== undefined ? { payload: asRecord.payload } : {}),
        pageText: pageText.slice(-6000),
      }
      break
    }
  }
} finally { await closeContext(context); await browser.close() }

const ids = entered.map((row) => sql(String(row.lineId))).join(',')
const readback = entered.length ? JSON.parse(readonlyQuery(`SELECT COALESCE(json_agg(json_build_object('lineId',pl.id,'payslipId',ps.id,'personId',pe.id,'jobNumber',pe.master_job_number,'period',ps.period_ref,'lineType',pl.line_type,'amount',pl.amount::text,'exactAmount',pl.exact_amount::text,'category',sc.name_ar,'trace',ct.steps,'targetPeriod',ct.produced_value->>'target_period') ORDER BY pe.master_job_number),'[]'::json)::text FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person pe ON pe.id=ps.person_id LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id LEFT JOIN resolution_trace ct ON ct.id=pl.trace_id WHERE pl.id IN (${ids})`, { name: 'cem05-p7-adjustments-readback', config }).result.trim()) as Array<Record<string, unknown>> : []
if (entered.length && readback.length !== entered.length) throw new Error(`P-7 CEM05 readback count mismatch: ${readback.length}/${entered.length}.`)
const p7RequiresComputedSlip = Boolean(failure && /payslip|payslip_id|قسيمة الراتب|قسيمة راتب|كشف راتب|بعد احتساب|احتساب الراتب|كشف الشهر/i.test(`${failure.message} ${JSON.stringify(failure.payload ?? {})} ${failure.pageText ?? ''}`))
const failureClass = failure ? (p7RequiresComputedSlip ? 'input (deferred, P-7 needs a computed slip)' : failure.status ? 'product' : !before.categories.length || before.mayPeriods === 0 ? 'environment' : /timeout|selector/i.test(failure.name + ' ' + failure.message) ? 'harness' : 'uncertain') : null
const unentered = inputs.filter((item) => !entered.some((row) => row.alias === item.alias)).map((item) => ({ ...item, category: categoryForSign(item.sign), reason: 'فروقات — workbook SALARY BE (Cementra May 2026 coverage)' }))
const output = {
  database: db, actor: 'U-104 / payroll accountant owning role', path: 'P-7 → تسوية جديدة → signed settlement component',
  convention: 'Signed May adjustments use the A-6 category whose sign matches the workbook SALARY BE input; amounts follow the orchestrator ruling rounded to two decimals; positive and negative signs are preserved.',
  before, screenOffer, requested: inputs, entered, readback, failure, failureClassification: failureClass,
  notEntered: unentered,
  outcome: failure ? 'P-7 did not accept the first requested May adjustment before P-2; remaining inputs left unentered for delta 3 unless listed entered.' : 'All ten signed May adjustments saved before P-2.',
}
const out = path.join(runDir, 'data/stage2-cem05-adjustments.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 }); writeFileSync(out, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`CEM05 P-7 adjustments ${JSON.stringify({ database: db, requested: inputs.length, entered: entered.length, notEntered: unentered.length, failureClassification: failureClass, failure: failure?.message ?? null, output: 'data/stage2-cem05-adjustments.json' })}\n`)

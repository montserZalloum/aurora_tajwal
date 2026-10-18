import { readFileSync } from 'node:fs'
import { p4 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { gotoScreen } from '../../../../../../tools/e2e/nav.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { openActor, personFor, saveData, saveShot, startTrace, stopSanitizedTrace } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new HarnessError('CONFIGURATION', 'Case 5 money comparison requires the guarded qaa database.')
const payrollPassword = readFileSync('/tmp/gdpa-role-password-qa-lane-a', 'utf8').trim()
const person = personFor('D02')
const browser = await launchBrowser(config)
const payroll = await openActor(browser, 'QA-GDPA-PAYROLL', payrollPassword)
let trace: string | null = null
let before: Record<string, any> = {}
let after: Record<string, any> = {}
let screenshot: string | null = null
try {
  await startTrace(payroll.context, 'GDP QA A case 5 P-4 fixed-pay unpaid money observation')
  await gotoScreen(payroll.page, 'P-4', {}, { config })
  after = await p4.readPayslip(payroll.page, { person: person.jobNumber, month: '2026-05' }, { config }) as unknown as Record<string, any>
  screenshot = await saveShot(payroll.page, 'D02', 'case5-unpaid-payslip-money')
  const earlierPayment = (after.versionOptions as Array<Record<string, string>> | undefined)?.find((option) =>
    /الصرف.*التشغيل 1/.test(String(option.label)))
  if (!earlierPayment?.value) throw new HarnessError('SELECTOR_NOT_FOUND', `P-4 does not expose the pre-unpaid payment sequence; visible version options=${JSON.stringify(after.versionOptions)}.`)
  before = await p4.readPayslip(payroll.page, { person: person.jobNumber, month: '2026-05', version: earlierPayment.value }, { config }) as unknown as Record<string, any>
} finally {
  trace = await stopSanitizedTrace(payroll.context, 'case5-unpaid-money-compare.zip')
  await closeContext(payroll.context)
  await browser.close()
}
const safeLines = (slip: Record<string, any>) => ((slip.lines as Array<Record<string, any>> | undefined) ?? []).map((line) => ({ type: line.type, amount: line.amount }))
const currentLabel = (after.versionOptions as Array<Record<string, string>> | undefined)?.find((option) => option.value === after.version)?.label ?? 'current payment sequence'
const row = { case: 5, alias: 'D02', derived: true, payRateKind: 'monthly', salaryJod: '840.0000',
  comparison: { priorPaymentSequence: 1, priorStatus: before.status, priorNet: before.net, priorLines: safeLines(before),
    currentPaymentSequence: /التشغيل 2/.test(currentLabel) ? 2 : null, currentStatus: after.status, currentNet: after.net, currentLines: safeLines(after) },
  observedMoneyNote: 'Record-only control: do not file the known OWNER-Q on fixed-pay unpaid deductions.', screenshot, trace,
  verdict: before.version !== after.version && after.status === 'محسوبة' ? 'PASS' : 'FAIL' }
saveData('case5-unpaid-money-compare', row)
process.stdout.write(JSON.stringify(row) + '\n')
if (row.verdict !== 'PASS') throw new HarnessError('DATABASE', 'P-4 did not compare an earlier and current D02 payment version.')

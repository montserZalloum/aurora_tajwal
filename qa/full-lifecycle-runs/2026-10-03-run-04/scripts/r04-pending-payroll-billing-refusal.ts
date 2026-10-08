import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/errors.js'
import { p2, t4, b1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('Pending payroll/billing refusal gate refuses a non-R04b database.')
const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: 'U-104' })
const billingContext = await createContext(browser, { config, userId: 'U-140' })
function failure(error: unknown) {
  if (error instanceof ProductError) return { type: 'ProductError', kind: error.kind, status: error.status ?? null, message: error.message, payload: error.payload ?? null }
  return { type: error instanceof Error ? error.name : 'unknown', message: error instanceof Error ? error.message : String(error) }
}
try {
  const payrollPage = await loginAs(payrollContext, 'U-104', config)
  const dayState = await t4.readEmployeeMonth(payrollPage, { alias: 'QA-E02', month: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'R04-pending-before-refusal-t4' })
  const july29Candidates = dayState.rows.flatMap((row: any) =>
    row.cells?.filter((cell: any) => cell.date === '2026-07-29').map((cell: any) => ({ contract: row.employment_contract_id, cell })) ?? [],
  )
  const pendingTarget = july29Candidates.find((item: any) => item.cell.attendance?.status === 'pending' && item.cell.attendance_record_id === null)
  const july29 = pendingTarget?.cell ?? july29Candidates[0]?.cell
  if (!july29 || july29.attendance?.status !== 'pending' || july29.attendance_record_id !== null) {
    throw new Error(`T-4 does not show QA-E02 July 29 pending without an attendance record: ${JSON.stringify(july29Candidates)}`)
  }
  let payrollResult: unknown
  try {
    payrollResult = await p2.runPayroll(payrollPage, { month: '2026-07', scope: 'QA Phosphate R04 Operations', stage: 'audit' }, { config, evidence: 'shot', evidenceKey: 'R04-pending-payroll-refusal' })
  } catch (error) { payrollResult = { refused: true, error: failure(error) } }

  const billingPage = await loginAs(billingContext, 'U-140', config)
  let billingResult: unknown
  try {
    billingResult = await b1.runBilling(billingPage, { contract: 'CNT-2025-204', period: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'R04-pending-billing-refusal' })
  } catch (error) { billingResult = { refused: true, error: failure(error) } }
  const evidence = {
    database: config.expectedDb,
    pendingDay: { employee: 'QA-E02', date: '2026-07-29', status: july29.attendance.status, noRecord: july29.attendance_record_id === null, pendingReasons: july29.attendance.pending_reasons },
    actors: { payroll: 'U-104/payroll_accountant', billing: 'U-140/project_manager' },
    payrollAttempt: payrollResult,
    billingAttempt: billingResult,
  }
  await writeFile(`${config.runDir}/data/pending-gate-refusals.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(payrollContext)
  await closeContext(billingContext)
  await browser.close()
}

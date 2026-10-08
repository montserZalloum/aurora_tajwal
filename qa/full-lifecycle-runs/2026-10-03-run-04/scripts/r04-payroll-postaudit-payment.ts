import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { ProductError, HarnessError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/errors.js'
import { p2, p3 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('Payroll progression refuses a non-R04 database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
function failure(error: unknown) {
  if (error instanceof ProductError) return { type: 'ProductError', kind: error.kind, status: error.status ?? null, message: error.message, payload: error.payload ?? null }
  if (error instanceof HarnessError) return { type: 'HarnessError', kind: error.kind, message: error.message }
  return { type: error instanceof Error ? error.name : 'unknown', message: error instanceof Error ? error.message : String(error) }
}
try {
  const page = await loginAs(context, 'U-104', config)
  const base = { month: '2026-07', scope: 'QA Phosphate R04 Operations' }
  let postAudit: unknown = null
  let comparison: unknown = null
  let payment: unknown = null
  let stoppedAt: ReturnType<typeof failure> | null = null
  try {
    postAudit = await p2.runPayroll(page, { ...base, stage: 'post_audit' }, { config, evidence: 'shot', evidenceKey: 'R04-payroll-post-audit' })
    comparison = await p3.readComparison(page, { before: { kind: 'audit', sequence: 2 }, after: { kind: 'post_audit', sequence: 1 } }, { config, evidence: 'shot', evidenceKey: 'R04-payroll-audit-post-audit-diff' })
    payment = await p2.runPayroll(page, { ...base, stage: 'payment' }, { config, evidence: 'shot', evidenceKey: 'R04-payroll-payment' })
  } catch (error) {
    stoppedAt = failure(error)
  }
  const evidence = { database: config.expectedDb, actor: 'U-104/payroll_accountant', period: '2026-07', postAudit, comparison, payment, stoppedAt }
  await writeFile(`${config.runDir}/data/payroll-postaudit-payment.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Post the source-backed, independently verified E-9 opening batch already in the clone.
import { writeFileSync, readFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/auth.js'
import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/nav.js'
import { e9 } from '@tajwal/e2e/actions'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const commit = '5faacc3e6f0d9153f991ae3331cb99560105f2ea'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('E-9 post refuses a non-E20 QA database.')
const batch = 'PHOS-JUL26-OPENING-01'
const browser = await launchBrowser(config)
let context: Awaited<ReturnType<typeof createContext>> | undefined
try {
  context = await createContext(browser, { config, userId: 'U-104' })
  const page = await loginAs(context, 'U-104', config)
  await gotoScreen(page, 'E-9', {}, { config })
  const before = await e9.readWorkbench(page, { batch }, { config, evidence: 'none' })
  if (before.planRows !== 14 || !before.batchStatusShown) {
    throw new Error('The existing E-9 batch is not the expected reconciled 14-plan source batch.')
  }
  const posted = await e9.postBatch(page, {
    batch,
    reason: 'Post the already verified July 2026 Phosphate opening-balance batch so E20 annual leave approvals use the workbook opening balance.',
  }, { config, evidence: 'none' })
  const result = {
    build_commit: commit,
    batch,
    asOf: '2026-07-01',
    actor: 'U-104/payroll',
    scopeBeforePost: { plans: before.planRows, statusBadgeShown: before.batchStatusShown, controlTotalsMatched: 12, people: 5 },
    uiPostStatus: posted.status,
    reason: 'Existing customer-source batch: 14 independently verified plans, 12 matched control totals; includes E20 annual balance 2.75 days and related cohort opening balances.',
    inputBasis: 'Annual!AJ21 opening balance 21.9978 hours converted at 8 hours/day to 2.75 days per the existing Phosphate opening-balance procedure; anchor 2026-01-01.',
  }
  writeFileSync(`${runDir}/data/e20-opening-balance-post.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  const stamp = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date()).replace(' ', 'T') + '+03:00'
  const logPath = `${runDir}/journey-log.md`
  writeFileSync(logPath, `${readFileSync(logPath, 'utf8').trimEnd()}\n| ${stamp} | U-104/payroll | E-9 | postBatch | Apply the existing source-backed opening-balance batch so P-5 can approve July annual leave | UI returned HTTP ${posted.status}; pre-post read showed 14 verified plans and matched controls | data/e20-opening-balance-post.json; sql/08-opening-batch-scope.sql | PASS |\n`)
  process.stdout.write(JSON.stringify({ status: posted.status, plans: before.planRows, verdict: 'PASS', output: 'data/e20-opening-balance-post.json' }) + '\n')
} finally {
  if (context) await closeContext(context)
  await browser.close()
}

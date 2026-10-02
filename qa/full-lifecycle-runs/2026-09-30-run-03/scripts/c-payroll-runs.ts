import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { p2, p3, p4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('Payroll run refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-PAYROLL-PROP' })
try {
  const page = await loginAs(context, 'QA-R03-PAYROLL-PROP', config)
  const scope = 'QA Phosphate R03 Operations'
  const selectedPeriod = await p2.selectPeriod(page, { month: '2026-07', scope }, { config })
  const runs = await p2.readRuns(page, {}, { config, evidence: 'shot', evidenceKey: 'C-P2-run-history-july' })
  const comparison = await p3.readComparison(page, { before: { kind: 'audit', sequence: 1 }, after: { kind: 'post_audit', sequence: 1 } }, { config, evidence: 'shot', evidenceKey: 'C-P3-audit-post-audit-diff' })
  const payslips = []
  for (const alias of ['QA-E01', 'QA-E02', 'QA-E03', 'QA-E04']) {
    payslips.push(await p4.readPayslip(page, { person: alias, month: '2026-07' }, { config, evidence: 'shot', evidenceKey: `C-P4-payment-${alias}` }))
  }
  const result = { database: config.expectedDb, period: '2026-07', actor: 'QA-R03-PAYROLL-PROP', selectedPeriod, runs, comparison, payslips }
  writeFileSync(`${runDir}/data/c-payroll-version-chain.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

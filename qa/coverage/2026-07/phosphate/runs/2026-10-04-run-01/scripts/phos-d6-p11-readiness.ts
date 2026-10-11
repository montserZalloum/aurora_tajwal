import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('P-11 readiness refuses a non-Phosphate QA database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const read = await p11.readReadiness(page, { month: '2026-07', scope: 'الفوسفات' }, { config, evidence: 'none' })
  const stateCounts: Record<string, number> = {}
  for (const blocker of read.approvalBlockers) stateCounts[blocker.state] = (stateCounts[blocker.state] ?? 0) + 1
  const result = {
    period: '2026-07',
    scope: 'PHOSPHATE',
    role: 'payroll_accountant',
    status: read.status,
    queue_blocker_count: read.blockers.length,
    queue_blocker_kinds: [...new Set(read.blockers.map((row) => String(row.key).split(/[/:|]/).filter(Boolean).slice(-1)[0] ?? 'unclassified'))],
    approval_blocker_count: read.approvalBlockers.length,
    approval_states: stateCounts,
    payment_run_readiness: read.paymentRun,
    no_chain_summary_present: !!read.noChainSummaryText,
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/p11-readiness-before-close.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

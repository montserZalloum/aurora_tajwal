import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('July P-11 approval refuses a non-R04 database.')
const proposal = JSON.parse(readFileSync(`${runDir}/data/p11-readiness-propose.json`, 'utf8')) as {
  proposal?: { status?: number; json?: { period_id?: string; status?: string } }
}
if (proposal.proposal?.status !== 200 || proposal.proposal.json?.status !== 'proposed') throw new Error('No successful P-11 proposal is available to approve.')
const period = { month: '2026-07', scope: 'QA Phosphate R04 Operations' }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  const response = await p11.approve(page, period, { config, evidence: 'shot', evidenceKey: 'R04-p11-close-approved-by-HR' })
  const result = { database: config.expectedDb, actor: 'U-133/hr', proposalPeriodId: proposal.proposal.json.period_id, period, response }
  writeFileSync(`${runDir}/data/p11-close-approval.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

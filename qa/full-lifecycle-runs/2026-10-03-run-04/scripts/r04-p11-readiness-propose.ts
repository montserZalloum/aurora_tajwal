import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { ProductError, HarnessError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/errors.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('July P-11 close proposal refuses a non-R04 database.')
const period = { month: '2026-07', scope: 'QA Phosphate R04 Operations' }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
function failure(error: unknown) {
  if (error instanceof ProductError) return { type: 'ProductError', kind: error.kind, status: error.status ?? null, message: error.message, payload: error.payload ?? null }
  if (error instanceof HarnessError) return { type: 'HarnessError', kind: error.kind, message: error.message }
  return { type: error instanceof Error ? error.name : 'unknown', message: error instanceof Error ? error.message : String(error) }
}
try {
  const page = await loginAs(context, 'U-104', config)
  const readiness = await p11.readReadiness(page, period, { config, evidence: 'shot', evidenceKey: 'R04-p11-readiness-before-close' })
  let proposal: unknown = null
  let stoppedAt: ReturnType<typeof failure> | null = null
  try {
    proposal = await p11.propose(page, period, { config, evidence: 'shot', evidenceKey: 'R04-p11-close-proposal' })
  } catch (error) {
    stoppedAt = failure(error)
  }
  const evidence = { database: config.expectedDb, period, actor: 'U-104/payroll_accountant', readiness, proposal, stoppedAt }
  await writeFile(`${config.runDir}/data/p11-readiness-propose.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

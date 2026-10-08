import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/errors.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('Final July P-11 proposal refuses a non-R04 database.')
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
  const readiness = await p11.readReadiness(page, period, { config, evidence: 'shot', evidenceKey: 'R04-p11-final-readiness' })
  let proposal: unknown = null
  let stoppedAt: ReturnType<typeof failure> | null = null
  try {
    proposal = await p11.propose(page, period, { config, evidence: 'shot', evidenceKey: 'R04-p11-final-proposal' })
  } catch (error) {
    stoppedAt = failure(error)
  }
  const result = { database: config.expectedDb, period, actor: 'U-104/payroll_accountant', readiness, proposal, stoppedAt }
  writeFileSync(`${config.runDir}/data/p11-final-readiness-propose.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

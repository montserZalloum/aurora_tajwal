// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// Read-only leave type and request summary before S7 decisions; no employee rows are persisted.
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import * as a7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/a7.js'
import * as p5 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/p5.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('S7 preflight requires guarded DB A.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  const types = await a7.readTypes(page, {}, { config })
  const tierSchedules = []
  for (const typeCode of ['ANNUAL', 'SICK']) tierSchedules.push(await a7.readTypeTiers(page, { typeCode }, { config }))
  const requests = await p5.readSummary(page, {}, { config })
  const evidence = { buildCommit, database: config.expectedDb, actorRole: 'HR', leaveTypes: types.types, tierSchedules, requestRows: requests.requestRows, balanceRows: requests.balanceRows }
  writeFileSync(`${config.runDir}/data/s7-leave-preflight.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ buildCommit, database: config.expectedDb, actorRole: 'HR', typeCount: types.types.length, requestRows: requests.requestRows, balanceRows: requests.balanceRows })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

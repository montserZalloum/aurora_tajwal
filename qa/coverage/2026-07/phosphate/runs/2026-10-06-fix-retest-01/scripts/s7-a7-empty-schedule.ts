// Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
// Isolated A-7 empty-schedule action retry; no request creation or unrelated UI mutation.
import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/auth.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/errors.js'
import * as a7 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/a7.js'

const buildCommit = 'b3abd7b17180082ec1988a64c944ee012d85e735'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_pfr_a') throw new Error('S7 A-7 probe requires guarded DB A.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  const schedule = await a7.readTypeTiers(page, { typeCode: 'SICK' }, { config })
  let save: Record<string, unknown>
  try {
    const result = await a7.saveTypeTiers(page, { typeCode: 'SICK', tiers: [], replaceExisting: true }, { config })
    save = { verdict: 'saved', status: result.status, tierCount: result.tierCount }
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : ''
    save = {
      verdict: 'refused',
      class: error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain',
      kind: error instanceof ProductError || error instanceof HarnessError ? error.kind : error instanceof Error ? error.name : 'unknown',
      status: error instanceof ProductError ? error.status ?? null : null,
      message: error instanceof Error ? error.message.replace(/[0-9a-f-]{24,}/gi, '[masked]').replace(/[0-9]{6,}/g, '[masked]') : '',
      cause: cause.replace(/[0-9a-f-]{24,}/gi, '[masked]').replace(/[0-9]{6,}/g, '[masked]').slice(0, 1000),
    }
  }
  const evidence = { buildCommit, database: config.expectedDb, actorRole: 'HR', typeCode: 'SICK', beforeTierCount: schedule.tiers.length, save }
  writeFileSync(`${config.runDir}/data/s7-a7-empty-schedule.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ buildCommit, database: config.expectedDb, typeCode: 'SICK', beforeTierCount: schedule.tiers.length, save })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

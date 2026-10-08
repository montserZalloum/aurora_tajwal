import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/errors.js'
import { b2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('Delta 9 invoice issue refuses a non-R04e database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
function failure(error: unknown) {
  if (error instanceof ProductError) return { type: 'ProductError', kind: error.kind, status: error.status ?? null, message: error.message, payload: error.payload ?? null }
  if (error instanceof HarnessError) return { type: 'HarnessError', kind: error.kind, message: error.message }
  return { type: error instanceof Error ? error.name : 'unknown', message: error instanceof Error ? error.message : String(error) }
}
try {
  const page = await loginAs(context, 'U-140', config)
  let result: unknown = null
  let stoppedAt: ReturnType<typeof failure> | null = null
  try {
    result = await b2.issueInvoice(page, { contract: 'CNT-2025-204', period: '2026-07' }, {
      config, evidence: 'shot', evidenceKey: 'R04E-D9-july-invoice-issued-u140',
    })
  } catch (error) {
    stoppedAt = failure(error)
  }
  const evidence = { database: config.expectedDb, actor: 'U-140/project_manager', contract: 'CNT-2025-204', period: '2026-07', result, stoppedAt }
  await writeFile(`${config.runDir}/data/r04e-delta9-invoice-issued-u140.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

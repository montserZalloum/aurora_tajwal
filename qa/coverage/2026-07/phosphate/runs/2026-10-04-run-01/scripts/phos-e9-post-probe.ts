import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { e9 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('E-9 post probe refuses a non-phosphate QA database.')
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const setup = JSON.parse(readFileSync(`${runDir}/data/opening-balance-setup.json`, 'utf8')) as { batch: string }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  try {
    const result = await e9.postBatch(page, { batch: setup.batch, reason: 'July 2026 Phosphate coverage opening balances; all source amounts reconciled.' }, { config })
    writeFileSync(`${runDir}/data/opening-balance-post-probe.json`, `${JSON.stringify({ status: 'done', httpStatus: result.status }, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`POST ${result.status}\n`)
  } catch (error) {
    const failure = error as Error & { kind?: string; status?: number; payload?: unknown }
    const payload = failure.payload && typeof failure.payload === 'object' ? failure.payload as Record<string, unknown> : {}
    const safe = {
      status: 'blocked',
      errorKind: failure.kind ?? failure.name,
      httpStatus: failure.status ?? null,
      responseKeys: Object.keys(payload).sort(),
      responseCode: typeof payload['code'] === 'string' && /^[A-Z][A-Z0-9_]+$/.test(payload['code']) ? payload['code'] : null,
    }
    writeFileSync(`${runDir}/data/opening-balance-post-probe.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`${JSON.stringify(safe)}\n`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

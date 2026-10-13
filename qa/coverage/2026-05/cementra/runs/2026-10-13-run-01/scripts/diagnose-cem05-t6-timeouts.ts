import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t6 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) throw new Error('CEM05 T-6 timeout diagnosis requires the guarded main stack.')
const probes = [
  { alias: 'M46', date: '2026-05-10' },
  { alias: 'M55', date: '2026-05-16' },
]
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const outcomes: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  for (const probe of probes) {
    const events: Array<Record<string, unknown>> = []
    const onRequest = (request: typeof page extends never ? never : any) => {
      const url = new URL(request.url())
      if (url.pathname.endsWith('/punches')) events.push({ event: 'request', method: request.method(), date: url.searchParams.get('date') })
    }
    const onResponse = (response: typeof page extends never ? never : any) => {
      const url = new URL(response.url())
      if (url.pathname.endsWith('/punches')) events.push({ event: 'response', status: response.status(), date: url.searchParams.get('date') })
    }
    const onFailed = (request: typeof page extends never ? never : any) => {
      const url = new URL(request.url())
      if (url.pathname.endsWith('/punches')) events.push({ event: 'requestfailed', date: url.searchParams.get('date'), failure: request.failure()?.errorText ?? null })
    }
    page.on('request', onRequest)
    page.on('response', onResponse)
    page.on('requestfailed', onFailed)
    try {
      const result = await t6.readPunchesForPersonDay(page, probe, { config })
      outcomes.push({ ...probe, result: 'PASS', rows: result.rows.length, pairs: result.pairs.length, totals: result.totals, events })
    } catch (error) {
      outcomes.push({ ...probe, result: 'ERROR', error: error instanceof Error ? `${error.name}: ${error.message}` : String(error), events })
    } finally {
      page.off('request', onRequest)
      page.off('response', onResponse)
      page.off('requestfailed', onFailed)
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const output = { database: config.expectedDb, apiPort: config.apiPort, appPort: config.appPort, actor: 'U-140', purpose: 'Read-only retry and request/response timing diagnosis for prior shared T-6 timeouts.', outcomes }
const out = path.join(config.runDir, 'data/stage2-cem05-t6-timeout-diagnosis.json')
mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
writeFileSync(out, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, outcomes: outcomes.map(({ alias, date, result, error, events }) => ({ alias, date, result, error, events })) })}\n`)

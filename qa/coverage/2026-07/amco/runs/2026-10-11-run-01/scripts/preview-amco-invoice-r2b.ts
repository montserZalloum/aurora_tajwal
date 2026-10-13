import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { b2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2b' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO B-2 preview requires the guarded r2b DB and 3560/4733 stack.')
}
const health = await fetch(`${config.appUrl}/api/health`)
if (!health.ok || health.headers.get('x-qa-upstream-port') !== String(config.apiPort)) {
  throw new Error('AMCO B-2 preview app proxy is not connected to the guarded API.')
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const result = await b2.previewInvoice(page, { contract: 'AMCO-2026-07', period: '2026-07' }, {
    config, evidence: 'shot', evidenceKey: 'amco-b2-july-invoice-preview-r2b',
  })
  const output = {
    database: config.expectedDb,
    actor: 'U-104',
    contract: 'AMCO-2026-07',
    period: '2026-07',
    action: 'B-2 previewInvoice',
    ...result,
  }
  const outputPath = path.join(config.runDir, 'data', 'invoice-preview-r2b.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

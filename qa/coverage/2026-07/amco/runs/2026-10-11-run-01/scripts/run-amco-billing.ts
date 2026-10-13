import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { b1 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO B-1 run requires the guarded redo DB and 3560/4733 stack.')
}
const before = Number(readonlyQuery(`SELECT count(*) FROM billing_run WHERE trim(period::text)='2026-07'`, {
  name: 'amco-billing-run-count-before', config,
}).result.trim())
if (before !== 0) throw new Error(`Refusing a duplicate AMCO July billing run; existing period run count=${before}.`)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const result = await b1.runBilling(page, { contract: 'AMCO-2026-07', period: '2026-07' }, {
    config, evidence: 'shot', evidenceKey: 'amco-b1-july-billing-run',
  })
  const output = { database: config.expectedDb, actor: 'U-104', contract: 'AMCO-2026-07', period: '2026-07', before_run_count: before, ...result }
  const outputPath = path.join(config.runDir, 'data', 'billing-run-ui-result.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

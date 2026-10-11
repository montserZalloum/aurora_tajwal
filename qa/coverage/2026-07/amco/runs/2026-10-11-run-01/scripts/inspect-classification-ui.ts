import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createContext, closeContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { t1 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO classification UI inspection requires the guarded working DB and 3560/4733 stack.')
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const opened = await t1.openPersonDay(page, {
    alias: '90000',
    date: '2026-07-01',
    siteName: 'AMCO H.K. Housekeeping',
    departmentName: 'Expact Housekeeping',
  }, { config })
  const screenshotPath = path.join(config.runDir, 'screenshots', 'amco-t1-classification-stale.png')
  await page.screenshot({ path: screenshotPath, fullPage: true })
  const output = {
    database: config.expectedDb,
    actor: 'U-140',
    screen: 'T-1',
    month: '2026-07',
    reference: 'A01 / job 90000',
    contract_id: opened.contractId,
    record_id: opened.recordId,
    cell_text: opened.cellText,
    screenshot: 'screenshots/amco-t1-classification-stale.png',
  }
  const outputPath = path.join(config.runDir, 'data', 'classification-ui-readback.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

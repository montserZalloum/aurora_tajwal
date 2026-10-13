import { readFileSync } from 'node:fs'
import path from 'node:path'
import { a12 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'

const config = loadConfig()
assertGuardedDatabase(config)
const apply = JSON.parse(readFileSync(path.join(config.runDir, 'data/amco-profile-apply-r2.json'), 'utf8')) as { response: { json: { rule_set_id: string } } }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  await a12.runCompleteness(page, { ruleSetId: apply.response.json.rule_set_id }, { config })
  const counts = {
    rerun: await page.getByTestId('a12-rerun').count(),
    rows: await page.getByTestId('a12-row').count(),
    acknowledge: await page.getByTestId('a12-acknowledge').count(),
    tables: await page.locator('main table').count(),
    bodyText: (await page.locator('main').innerText()).slice(-5000),
  }
  process.stdout.write(`${JSON.stringify(counts, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

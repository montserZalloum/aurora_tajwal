import path from 'node:path'
import { p2, p4 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_cemo07') throw new HarnessError('CONFIGURATION', 'G58 screenshot recapture requires its guarded CEMO clone.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  await p2.readExistingRunSummary(page, { month: '2026-07', scope: 'سمنترا — الأقسام الأخرى / الراجحي-اقسام', versionKind: 'audit', sequence: 1 }, { config, evidence: 'none' })
  await page.addStyleTag({ content: 'main table tbody td:first-child{visibility:hidden!important}aside>div:last-child{visibility:hidden!important}' })
  await page.screenshot({ path: path.join(config.runDir, 'screenshots', 'g58-cemo-p2-audit.png'), animations: 'disabled', fullPage: true })

  await p4.readPayslip(page, { person: '90000', month: '2026-07', slip: 'sibling' }, { config, evidence: 'none' })
  await page.addStyleTag({ content: '[data-testid="p4-person-search"]{visibility:hidden!important}[data-testid="p4-tab"]{visibility:hidden!important}aside>div:last-child{visibility:hidden!important}main section.card.shrink-0{visibility:hidden!important}' })
  await page.screenshot({ path: path.join(config.runDir, 'screenshots', 'g58-cemo-july-recompute.png'), animations: 'disabled', fullPage: true })
  process.stdout.write(JSON.stringify({ database: config.expectedDb, screenshots: ['screenshots/g58-cemo-p2-audit.png','screenshots/g58-cemo-july-recompute.png'] }) + '\n')
} finally {
  await closeContext(context)
  await browser.close()
}

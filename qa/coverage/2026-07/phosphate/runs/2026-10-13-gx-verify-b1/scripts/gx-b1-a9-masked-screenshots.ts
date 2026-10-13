import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { a9 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1') throw new Error('Masked A-9 read-back requires the guarded QB1 clone.')
const runDir = config.runDir
const screenshotsDir = path.join(runDir, 'screenshots')
mkdirSync(screenshotsDir, { recursive: true, mode: 0o700 })
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  await a9.readRuleSets(page, { status: 'active' }, { config, evidence: 'none' })
  const viewport = page.viewportSize()
  if (!viewport || viewport.width < 1300 || viewport.height < 750) throw new Error('Unexpected viewport for masked A-9 evidence.')
  const list = page.locator('main table').first()
  await list.waitFor({ state: 'visible' })
  const listBox = await list.boundingBox()
  if (!listBox) throw new Error('A-9 rule-set table is not visible for masked read-back.')
  // Clip to the rule-set version/name/status/range/kind columns. This omits the
  // author/activation columns and the global user header while retaining the
  // active version and its predecessor as visible UI evidence.
  await page.screenshot({
    path: path.join(screenshotsDir, 'qb1-a9-active-rule-set-masked.png'),
    clip: { x: 440, y: Math.max(0, listBox.y - 32), width: Math.min(740, viewport.width - 440), height: Math.min(430, viewport.height - Math.max(0, listBox.y - 32)) },
    animations: 'disabled',
  })
  // The card strip shows the active version and effective date, with no actor fields.
  await page.screenshot({
    path: path.join(screenshotsDir, 'qb1-a9-active-summary-masked.png'),
    clip: { x: 0, y: 112, width: 1190, height: 190 },
    animations: 'disabled',
  })
  process.stdout.write(JSON.stringify({
    database: config.expectedDb,
    actor: 'U-104/payroll_accountant',
    actionUsed: 'a9.readRuleSets',
    screenshotPaths: [
      'screenshots/qb1-a9-active-rule-set-masked.png',
      'screenshots/qb1-a9-active-summary-masked.png',
    ],
    masking: 'Recaptured browser viewport clips omit the current-user header and author/activation columns; no original screenshot was altered.',
    capturedAt: new Date().toISOString(),
  }) + '\n')
} finally {
  await closeContext(context)
  await browser.close()
}

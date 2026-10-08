import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('T-2 diagnostic refuses a non-R04e database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-112' })
try {
  const page = await loginAs(context, 'U-112', config)
  const observed: Array<Record<string, unknown>> = []
  const failedRequests: Array<Record<string, unknown>> = []
  const browserErrors: string[] = []
  page.on('pageerror', (error) => browserErrors.push(error.message))
  page.on('console', (message) => { if (message.type() === 'error') browserErrors.push(message.text()) })
  page.on('requestfailed', (request) => {
    if (request.url().includes('/daily-sheets/') && request.url().includes('/approval')) {
      failedRequests.push({ url: request.url(), failure: request.failure()?.errorText ?? null })
    }
  })
  page.on('response', async (response) => {
    const url = new URL(response.url())
    if (!url.pathname.endsWith('/approval') || !url.pathname.includes('/daily-sheets/')) return
    observed.push({ status: response.status(), url: url.pathname, body: await response.json().catch(() => null) })
  })
  const key = { date: '2026-07-25', site: 'QA Phosphate R04 Site', department: 'QA Phosphate R04 Operations' }
  const sheet = await t2.readDailySheet(page, key, { config })
  const approvalStrip = await t2.readApprovalStrip(page, key, { config, evidence: 'shot', evidenceKey: 'R04E-T2-jul25-approval-readback' })
  const visibleMainText = await page.locator('main').innerText()
  await page.screenshot({ path: `${config.runDir}/screenshots/r04e-t2-jul25-approval-diagnostic.png`, fullPage: true })
  const result = { database: config.expectedDb, actor: 'U-112/site_supervisor', key, sheetRows: sheet.rows.length, approvalStrip, visibleMainText, browserErrors, failedRequests, observed }
  await writeFile(`${config.runDir}/data/r04e-t2-jul25-approval-diagnostic.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

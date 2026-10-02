import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/nav.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03rt_open') throw new Error('Rtd P-11 inspection refuses a non-open retest database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const actor = 'QA-R03-SOD'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  await gotoScreen(page, 'P-11', { department: '01M3S26RHCWPVWE3P008EWRHBP', period: '2026-07' }, { config })
  await page.waitForLoadState('networkidle')
  await page.getByTestId('p11-period').waitFor({ state: 'visible' })
  const pages: Array<{ index: number; optionCount: number; julyOptions: Array<{ value: string | null; text: string }> }> = []
  for (let index = 0; index < 40; index++) {
    const allOptions = await page.getByTestId('p11-period').locator('option').evaluateAll(items => items.map(item => ({
        value: item.getAttribute('value'), text: (item.textContent ?? '').replace(/\s+/g, ' ').trim(),
      })))
    pages.push({ index, optionCount: allOptions.length, julyOptions: allOptions.filter(option => option.value?.endsWith('::2026-07')) })
    const next = page.getByTestId('p11-periods-pager-next')
    if (!await next.count() || await next.isDisabled()) break
    const previous = await page.getByTestId('p11-period').locator('option').first().getAttribute('value')
    await next.click()
    await page.waitForFunction(value => (document.querySelector('[data-testid="p11-period"] option') as HTMLOptionElement | null)?.value !== value, previous)
  }
  const result = { database: config.expectedDb, actor, url: page.url(), pages, p11Status: await page.getByTestId('p11-status').innerText().catch(() => null) }
  await page.screenshot({ path: `${runDir}/screenshots/RTD-P11-period-selector.png`, fullPage: true })
  writeFileSync(`${runDir}/data/RTD-p11-period-selector.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

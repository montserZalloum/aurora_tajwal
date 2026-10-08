import { mkdir } from 'node:fs/promises'
import { createContext, closeContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/nav.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('C-1 probe refuses a non-R04b database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-171' })
try {
  const page = await loginAs(context, 'U-171', config, 'external')
  const beforeUrl = page.url()
  const navText = await page.locator('aside nav').innerText().catch(() => '')
  let navigation: unknown = null
  let error = ''
  try { navigation = await gotoScreen(page, 'C-1', { date: '2026-07-01' }, { config }) }
  catch (cause) { error = cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause) }
  await mkdir(`${config.runDir}/screenshots`, { recursive: true })
  await page.screenshot({ path: `${config.runDir}/screenshots/R04-C1-navigation-probe.png`, fullPage: true })
  const result = {
    database: config.expectedDb, actor: 'U-171/external_client_rep', beforeUrl,
    navigation, error, finalUrl: page.url(), title: await page.title(),
    bodyText: (await page.locator('body').innerText().catch(() => '')).slice(0, 3000), navText,
  }
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

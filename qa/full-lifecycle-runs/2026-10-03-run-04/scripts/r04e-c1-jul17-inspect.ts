import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { c1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('C-1 July 4 inspection refuses a non-R04e database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-171' })
try {
  const page = await loginAs(context, 'U-171', config, 'external')
  const result = await c1.readClientSheets(page, { date: '2026-07-17', department: 'QA Phosphate R04 Operations' }, { config })
  const screenshot = 'screenshots/r04e-c1-jul17-external-list-probe.png'
  await page.screenshot({ path: `${config.runDir}/${screenshot}`, fullPage: true })
  const safe = { database: config.expectedDb, actor: 'U-171/external_client_rep', result, screenshot }
  await writeFile(`${config.runDir}/data/r04e-c1-jul17-inspect.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

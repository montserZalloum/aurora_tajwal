import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04c') throw new Error('T-2 July 4 probe refuses a non-R04c database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-112' })
try {
  const page = await loginAs(context, 'U-112', config)
  let result: unknown = null
  let failure: { name: string; message: string } | null = null
  try {
    result = await t2.materialiseDailySheetFromT2(page, {
      date: '2026-07-04', site: 'QA Phosphate R04 Site', department: 'QA Phosphate R04 Operations',
    }, { config })
  } catch (error) {
    failure = { name: error instanceof Error ? error.name : 'unknown', message: error instanceof Error ? error.message : String(error) }
  }
  const screenshot = `${config.runDir}/screenshots/r04c-t2-jul04-sheet-probe.png`
  await page.screenshot({ path: screenshot, fullPage: true }).catch(() => undefined)
  const evidence = { database: config.expectedDb, actor: 'U-112/site_supervisor', date: '2026-07-04', result, failure, screenshot }
  await writeFile(`${config.runDir}/data/r04c-t2-jul04-sheet-probe.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

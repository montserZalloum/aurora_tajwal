import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { c1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('C-1 screen probe refuses a non-R04 database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-171' })
try {
  const page = await loginAs(context, 'U-171', config, 'external')
  try {
    const result = await c1.readClientSheets(page, { date: '2026-07-17', department: 'QA Phosphate R04 Operations' }, { config, evidence: 'shot', evidenceKey: 'R04-C1-jul17-screen-probe' })
    const evidence = { database: config.expectedDb, actor: 'U-171/external_client_rep', result, url: page.url(), title: await page.title() }
    await writeFile(`${config.runDir}/data/c1-jul17-screen-probe.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`${JSON.stringify(evidence)}\n`)
  } catch (error) {
    const evidence = { database: config.expectedDb, actor: 'U-171/external_client_rep', url: page.url(), title: await page.title().catch(() => ''), bodyText: await page.locator('body').innerText().catch(() => ''), error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) }
    await page.screenshot({ path: `${config.runDir}/screenshots/r04-c1-jul17-screen-probe-failure.png`, fullPage: true }).catch(() => {})
    await writeFile(`${config.runDir}/data/c1-jul17-screen-probe.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`${JSON.stringify(evidence)}\n`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

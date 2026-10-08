import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('R04b guard refused')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const results = []
  for (const date of ['2026-07-13','2026-07-14','2026-07-27','2026-07-28']) {
    const sheet = await t2.readDailySheet(page, { date, site: 'QA Phosphate R04 Site', department: 'QA Phosphate R04 Operations' }, { config })
    const domRows = await page.locator('main table tbody tr').evaluateAll(rows => rows.map(row => ({ key: row.getAttribute('data-row-key'), text: (row.textContent ?? '').replace(/\s+/g, ' ').trim(), button: (() => { const button = row.querySelector('[data-testid=\"t2-accept-out-of-roster\"]') as HTMLButtonElement | null; return button ? { disabled: button.disabled, title: button.title, testid: button.getAttribute('data-testid') } : null })() })))
    results.push({ date, rows: sheet.rows, domRows, aliasMatchCount: await page.locator('main table tbody tr').filter({hasText: 'QA-E03'}).count() })
  }
  await writeFile(`${config.runDir}/data/rest-day-t2-rows.json`, `${JSON.stringify({ actor: 'U-140/project_manager', results }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(results)}\n`)
} finally { await closeContext(context); await browser.close() }

import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('T-2 read refuses a non-Phosphate QA database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const result = await t2.readDailySheet(page, { date: '2026-07-06', site: 'الفوسفات — الشيدية', department: 'الفوسفات' }, { config })
  const rows = result.rows as Array<Record<string, string>>
  const summary = {
    screen: 'T-2', actorRole: 'project_manager', date: '2026-07-06', rowCount: rows.length,
    columns: rows.length ? Object.keys(rows[0]!) : [],
    aliasMatchCount: rows.filter((row) => Object.values(row).some((value) => value.includes('E18'))).length,
    acceptControlRows: await page.getByTestId('t2-row').filter({ hasText: 'E18' }).count(),
  }
  mkdirSync(`${runDir}/data`, { recursive: true })
  writeFileSync(`${runDir}/data/rest-day-control-probe.json`, `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(summary)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

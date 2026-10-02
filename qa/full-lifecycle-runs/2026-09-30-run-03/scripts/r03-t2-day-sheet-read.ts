import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('T-2 readback refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()

const dates = ['2026-07-10', '2026-07-13', '2026-07-14', '2026-07-27', '2026-07-28']
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  const days = []
  for (const date of dates) {
    const result = await t2.readDailySheet(page, {
      date,
      site: 'QA Phosphate R03 Site',
      department: 'QA Phosphate R03 Operations',
    }, { config })
    days.push({ date, cohortRows: result.rows.filter((row) => Object.values(row).join(' ').match(/QA-E0[1-4]/)) })
  }
  const safe = { actor: 'QA-R03-OT-AUTH', readOnly: true, days }
  writeFileSync(`${runDir}/data/t2-out-of-roster-readback.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

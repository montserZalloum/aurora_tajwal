import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { t6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('T-6 runner refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const cases = [
  { alias: 'QA-E01', date: '2026-07-05' },
  { alias: 'QA-E02', date: '2026-07-15' },
  { alias: 'QA-E03', date: '2026-07-13' },
  { alias: 'QA-E04', date: '2026-07-22' },
]
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  const results = []
  for (const entry of cases) {
    const result = await t6.readPunchesForPersonDay(page, entry, {
      config, evidence: 'shot', evidenceKey: `B-t6-${entry.alias}-${entry.date}`,
    })
    results.push(result)
    process.stdout.write(`T-6 ${entry.alias} ${entry.date} rows=${result.rows.length} pairs=${result.pairs.length} repairs=${result.repairModes.join('|')}\n`)
  }
  writeFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/t6-readback.json', `${JSON.stringify({ actor: 'QA-R03-OT-AUTH', cases: results }, null, 2)}\n`, { mode: 0o600 })
} finally {
  await closeContext(context)
  await browser.close()
}

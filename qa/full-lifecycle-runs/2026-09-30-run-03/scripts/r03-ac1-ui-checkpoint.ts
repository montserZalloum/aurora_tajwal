import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { t1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('AC-1 UI readback refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
mkdirSync(path.join(config.runDir, 'screenshots'), { recursive: true, mode: 0o700 })

const cases = [
  { alias: 'QA-E01', date: '2026-07-10', key: 'C-AC1-QA-E01-2026-07-10-holiday-boundary' },
  { alias: 'QA-E02', date: '2026-07-04', key: 'C-AC1-QA-E02-2026-07-04-correction' },
  { alias: 'QA-E03', date: '2026-07-13', key: 'C-AC1-QA-E03-2026-07-13-rest-day' },
  { alias: 'QA-E03', date: '2026-07-25', key: 'C-AC1-QA-E03-2026-07-25-authorised-ot' },
  { alias: 'QA-E04', date: '2026-07-22', key: 'C-AC1-QA-E04-2026-07-22-pairing-defect' },
] as const

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  const days = []
  for (const item of cases) {
    const opened = await t1.openPersonDay(page, {
      alias: item.alias, date: item.date,
      siteName: 'QA Phosphate R03 Site', departmentName: 'QA Phosphate R03 Operations',
    }, { config })
    const detail = await t1.readDayDetail(page, { contractId: opened.contractId, date: item.date }, {
      config, evidence: 'shot', evidenceKey: item.key,
    })
    days.push({ alias: item.alias, date: item.date, cellText: opened.cellText, recordPresent: !!opened.recordId, detail: detail.text, why: detail.whyText, screenshotKey: item.key })
  }
  const result = { database: config.expectedDb, actor: 'QA-R03-OT-AUTH', readOnly: true, days }
  writeFileSync(`${runDir}/data/ac1-ui-readback.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { t1, t8 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('T-1/T-8 runner refuses a non-R03 database.')
// New A-13 actors use the private invitation password rather than the seed-account password.
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  const correction = await t1.correctManualEntry(page, {
    alias: 'QA-E02', date: '2026-07-04',
    siteName: 'QA Phosphate R03 Site', departmentName: 'QA Phosphate R03 Operations',
    clockIn: '06:41', clockOut: '18:10',
    reasonCode: 'خطأ إدخال — تصحيح',
    note: 'DERIVED Run 03 correction: reconcile the 2026-07-04 payable day from 11.25 h to 11.50 h (+0.25 h).',
  }, { config, evidence: 'full', evidenceKey: 'B-T1-E02-2026-07-04-derived-correction' })
  const history = await t8.readAdjustments(page, {
    alias: 'QA-E02', date: '2026-07-04',
    siteName: 'QA Phosphate R03 Site', departmentName: 'QA Phosphate R03 Operations',
  }, { config, evidence: 'shot', evidenceKey: 'B-T8-E02-2026-07-04-adjustment-history' })

  const result = {
    actor: 'QA-R03-OT-AUTH',
    correction: {
      status: correction.status,
      cellText: correction.cellText,
      response: correction.json,
    },
    history,
    expected: { fromHours: '11.2500', toHours: '11.5000', changeHours: '0.2500' },
  }
  writeFileSync('/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/data/t1-t8-correction.json', `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

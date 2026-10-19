// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Read existing E20 leave requests through P-5. Person identity is resolved in memory only.
import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/auth.js'
import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/tools/e2e/nav.js'
import { p5 } from '@tajwal/e2e/actions'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const commit = '5faacc3e6f0d9153f991ae3331cb99560105f2ea'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('P-5 read refuses a non-E20 QA database.')
const cohort = JSON.parse(readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json', 'utf8')) as { employees?: Array<{ alias: { value: string }; name?: { value: string } }> }
const subject = cohort.employees?.find((row) => row.alias.value === 'E20')?.name?.value
if (!subject) throw new Error('The alias-only cohort reference could not resolve E20 for the UI picker.')

const browser = await launchBrowser(config)
let context: Awaited<ReturnType<typeof createContext>> | undefined
try {
  context = await createContext(browser, { config, userId: 'U-133' })
  const page = await loginAs(context, 'U-133', config)
  await gotoScreen(page, 'P-5', {}, { config })
  const rows = await p5.readRequests(page, { person: subject }, { config, evidence: 'none' })
  const safeRows = rows.map(({ leaveType, dateRange, status }) => ({ leaveType, dateRange, status }))
  const result = { build_commit: commit, screen: 'P-5', actor: 'U-133/hr', alias: 'E20', rows: safeRows }
  writeFileSync(`${runDir}/data/e20-leave-request-status.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(JSON.stringify({ count: safeRows.length, rows: safeRows, output: 'data/e20-leave-request-status.json' }) + '\n')
} finally {
  if (context) await closeContext(context)
  await browser.close()
}

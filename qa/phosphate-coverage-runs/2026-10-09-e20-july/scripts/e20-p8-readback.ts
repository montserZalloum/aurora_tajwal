// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Read E20's July SS assessment through P-8 as U-104. Person lookup stays in memory.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { p8 } from '@tajwal/e2e/actions'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('P-8 readback refuses a non-E20 QA clone.')

const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const personKey = reference.employees.find((employee) => employee.alias?.value === 'E20')?.name?.value
if (!personKey) throw new Error('E20 P-8 in-memory search key is unavailable.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const result = await p8.readAssessment(page, { person: personKey, month: '2026-07' }, { config })
  const evidence = {
    build_commit: buildCommit,
    database: config.expectedDb,
    screen: 'P-8',
    actor: 'U-104',
    subject_alias: 'E20',
    month: '2026-07',
    outcome: result.assessment ? 'assessment_found' : 'no_assessment_row',
    total_row_count: result.total_row_count,
    pages_read: result.pages_read,
    assessment: result.assessment,
    payment_run_id: null,
    payment_run_version: null,
    note: result.assessment ? null : 'No matching July assessment row was visible; the payment P-2 attempt was refused before run creation.',
  }
  mkdirSync(`${runDir}/system`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/system/e20-ss-assessment.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

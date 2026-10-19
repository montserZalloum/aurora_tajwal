// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { t4 } from '@tajwal/e2e/actions'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('Classification readback refuses a non-E20 QA database.')
const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const subject = reference.employees.find((employee) => employee.alias?.value === 'E20')
if (!subject?.name?.value) throw new Error('Classification readback cannot resolve the in-memory E20 search key.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const result = await t4.readEmployeeMonth(page, { alias: subject.name.value, month: '2026-07' }, { config, evidence: 'none' })
  const raw = result.raw as Record<string, unknown>
  const candidate = (raw.classification_coverage ?? raw.coverage) as Record<string, unknown> | undefined
  const keys = ['status', 'period', 'missing', 'stale', 'refresh_state', 'refresh_reason_code', 'refresh_reason', 'in_flight_error', 'period_closed', 'period_frozen', 'current_classifier_version']
  const coverage = candidate ? Object.fromEntries(keys.filter((key) => key in candidate).map((key) => [key, candidate[key]])) : null
  const evidence = { build_commit: buildCommit, database: config.expectedDb, screen: 'T-4', actor_role: 'project_manager_read_only', subject_alias: 'E20', month: '2026-07', classification_coverage: coverage }
  mkdirSync(`${runDir}/system`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/system/e20-classification-coverage.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { t2 } from '@tajwal/e2e/actions'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('T-2 grid readback refuses a non-E20 QA database.')

const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const subject = reference.employees.find((employee) => employee.alias?.value === 'E20')
if (!subject?.name?.value) throw new Error('T-2 grid readback cannot resolve the in-memory E20 search key.')
const scope = { site: 'الفوسفات — الشيدية', department: 'الفوسفات' }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const days: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  for (let day = 1; day <= 31; day += 1) {
    const date = `2026-07-${String(day).padStart(2, '0')}`
    try {
      const result = await t2.readDailySheetGridCell(page, { ...scope, date, worker: subject.name.value }, { config, evidence: 'none' })
      days.push({ date, status: 'read', record_present: result.recordPresent, displayed_hours: result.hours, locked: result.locked, segments: result.segments })
      process.stdout.write(`${JSON.stringify({ date, status: 'read', displayed_hours: result.hours })}\n`)
    } catch (error) {
      const candidate = error as { kind?: unknown; name?: unknown; status?: unknown }
      const kind = typeof candidate.kind === 'string' ? candidate.kind : typeof candidate.name === 'string' ? candidate.name : 'UnknownError'
      const failureClass = kind === 'HarnessError' || kind === 'SELECTOR_NOT_FOUND' || kind === 'TIMEOUT' || kind === 'NAVIGATION' ? 'harness'
        : kind === 'ProductError' || kind === 'API_NON_2XX' || typeof candidate.status === 'number' ? 'product' : 'uncertain'
      days.push({ date, status: 'blocked', failure_class: failureClass, error_kind: kind, ...(typeof candidate.status === 'number' ? { http_status: candidate.status } : {}) })
      process.stdout.write(`${JSON.stringify({ date, status: 'blocked', failure_class: failureClass, error_kind: kind })}\n`)
    }
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/e20-t2-grid-hours.json`, `${JSON.stringify({
    build_commit: buildCommit,
    database: config.expectedDb,
    screen: 'T-2 monthly attendance grid via t2.readDailySheetGridCell',
    actor_role: 'project_manager_read_only',
    month: '2026-07',
    subject_alias: 'E20',
    days,
  }, null, 2)}\n`, { mode: 0o600 })
} finally {
  await closeContext(context)
  await browser.close()
}

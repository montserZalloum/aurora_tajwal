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
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('T-4 readback refuses a non-E20 QA database.')

const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const subject = reference.employees.find((employee) => employee.alias?.value === 'E20')
if (!subject?.name?.value) throw new Error('T-4 readback cannot resolve the in-memory E20 search key.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const result = await t4.readEmployeeMonth(page, { alias: subject.name.value, month: '2026-07' }, {
    config,
    evidence: 'shot',
    evidenceKey: 'e20-t4-july-month',
  })
  const raw = result.raw as {
    totals?: Record<string, unknown>
    rows?: Array<{ cells?: Array<Record<string, unknown>> }>
  }
  const cells = (raw.rows ?? []).flatMap((row) => row.cells ?? []).filter((cell) => String(cell.date ?? '').startsWith('2026-07-'))
  const days = cells.map((cell) => {
    const payable = cell.payable_seconds as { seconds?: unknown } | number | null
    return {
      date: String(cell.date),
      day_class: String(cell.day_kind ?? 'unknown'),
      displayed_hours: cell.hours === null || cell.hours === undefined ? null : String(cell.hours),
      payable_seconds: typeof payable === 'number' ? payable : payable && typeof payable.seconds === 'number' ? payable.seconds : null,
    }
  }).sort((left, right) => left.date.localeCompare(right.date))
  const evidence = {
    build_commit: buildCommit,
    database: config.expectedDb,
    screen: 'T-4',
    actor_role: 'project_manager_read_only',
    month: '2026-07',
    subject_alias: 'E20',
    days,
    total_fields: Object.fromEntries(Object.entries(raw.totals ?? {}).filter(([key]) => !/(id|name|person|contract)/i.test(key))),
  }
  mkdirSync(`${runDir}/system`, { recursive: true, mode: 0o700 })
  mkdirSync(`${runDir}/screenshots`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/system/e20-t4-month.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  writeFileSync(`${runDir}/screenshots/e20-t4-july-month.json`, `${JSON.stringify({ build_commit: buildCommit, database: config.expectedDb, screen: 'T-4', actor_role: 'project_manager_read_only', subject_alias: 'E20', month: '2026-07', capture: 'shared t4.readEmployeeMonth shot, attendance strip crop' }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ build_commit: buildCommit, month: '2026-07', alias: 'E20', day_count: days.length, screenshot: 'screenshots/e20-t4-july-month.png', displayed_total_fields: Object.keys(evidence.total_fields) })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Check U-104's P-2 history for a July run before attempting a P-4 read.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { p2 } from '@tajwal/e2e/actions'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('P-4 availability read refuses a non-E20 clone.')
// Validate E20's source entry without copying its name into evidence; no person selector is needed when no run exists.
const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
if (!reference.employees.some((employee) => employee.alias?.value === 'E20' && employee.name?.value)) throw new Error('E20 source alias is unavailable.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const rows = await p2.readRuns(page, {}, { config, evidence: 'none' })
  const julyRows = rows.filter((row) => Object.values(row).some((value) => value === '2026-07' || value.includes('2026-07')))
  const safe = {
    build_commit: buildCommit,
    database: config.expectedDb,
    screen: 'P-4',
    actor: 'U-104',
    subject_alias: 'E20',
    period: '2026-07',
    outcome: julyRows.length ? 'july_run_found_review_required' : 'unavailable_no_july_run',
    p2_history_july_run_count: julyRows.length,
    p2_history_columns: Object.keys(julyRows[0] ?? rows[0] ?? {}).filter((key) => !/(person|name|employee|job|id)/i.test(key)),
    run_id: null,
    version: null,
    lines: [],
    note: julyRows.length
      ? 'A July P-2 history row exists; a P-4 read is still required for that run.'
      : 'U-104 P-2 history has no July run. The July payment attempt returned BlockingItems 409 before run creation, so P-4 has no run/version or lines to read.',
  }
  mkdirSync(`${runDir}/system`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/system/e20-payslip.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

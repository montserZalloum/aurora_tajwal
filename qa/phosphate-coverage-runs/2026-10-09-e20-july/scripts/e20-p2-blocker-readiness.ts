// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Read P2's blocked July dates in T-2; persist aliases and blocker codes only.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { t2 } from '@tajwal/e2e/actions'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('T-2 blocker readiness refuses a non-E20 QA clone.')

type Reference = { employees: Array<{ alias?: { value?: string }; name?: { value?: string } }> }
const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as Reference
const aliasByName = new Map(reference.employees.flatMap((item) =>
  item.alias?.value && item.name?.value ? [[item.name.value, item.alias.value] as const] : [],
))
const payroll = JSON.parse(readFileSync(`${runDir}/system/e20-payroll-run.json`, 'utf8')) as {
  build_commit: string
  blockers?: { items?: Array<{ days_by_alias?: Record<string, string[]> }> }
}
if (payroll.build_commit !== buildCommit) throw new Error('P-2 refusal evidence does not match this build.')
const dates = [...new Set((payroll.blockers?.items ?? []).flatMap((item) => Object.values(item.days_by_alias ?? {}).flat()))].sort()
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
const output: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-121', config)
  for (const date of dates) {
    try {
      const result = await t2.readDailySheetReadiness(page, {
        date,
        site: 'الفوسفات — الشيدية',
        department: 'الفوسفات',
      }, { config, evidence: 'none' })
      output.push({
        date,
        verdict: result.ready ? 'READY' : 'BLOCKED',
        blocker_count: result.blockers.length,
        blockers: result.blockers.map((blocker) => ({
          alias: aliasByName.get(blocker.employee.display_name) ?? 'other-unmapped',
          date: blocker.day,
          kind: blocker.kind,
          has_resolution_link: Boolean(blocker.resolution),
        })),
      })
    } catch (error) {
      const candidate = error as { kind?: unknown; status?: unknown }
      const kind = typeof candidate.kind === 'string' ? candidate.kind : error instanceof Error ? error.name : 'UnknownError'
      const classification = ['HarnessError', 'SELECTOR_NOT_FOUND', 'TIMEOUT', 'NAVIGATION'].includes(kind) ? 'harness'
        : ['ProductError', 'API_NON_2XX', 'VISIBLE_ERROR'].includes(kind) || typeof candidate.status === 'number' ? 'product' : 'uncertain'
      output.push({ date, verdict: 'ERROR', class: classification, error_kind: kind, ...(typeof candidate.status === 'number' ? { http_status: candidate.status } : {}) })
    }
  }
  const safe = { build_commit: buildCommit, database: config.expectedDb, actor: 'U-121', dates: output }
  writeFileSync(`${runDir}/system/e20-p2-blocker-readiness.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ build_commit: buildCommit, dates: output })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

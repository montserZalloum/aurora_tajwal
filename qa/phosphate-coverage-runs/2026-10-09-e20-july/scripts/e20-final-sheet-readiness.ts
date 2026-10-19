// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { t2 } from '@tajwal/e2e/actions'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('E20 sheet preflight refuses a non-E20 QA database.')

const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const aliasByName = new Map(reference.employees.flatMap((item) =>
  item.alias?.value && item.name?.value ? [[item.name.value, item.alias.value] as const] : [],
))
const dates = Array.from({ length: 31 }, (_, index) => `2026-07-${String(index + 1).padStart(2, '0')}`)
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
const output: Array<Record<string, unknown>> = []

try {
  const page = await loginAs(context, 'U-121', config)
  for (const date of dates) {
    const key = { date, site, department }
    const item: Record<string, unknown> = { date }
    try {
      const readiness = await t2.readDailySheetReadiness(page, key, { config })
      const approval = await t2.readApprovalStrip(page, key, { config, evidence: 'none' })
      item.readiness = {
        ready: readiness.ready,
        signDisabled: readiness.signDisabled,
        signReasonPresent: Boolean(readiness.signReason),
        blockerCount: readiness.blockers.length,
        blockers: readiness.blockers.map((blocker) => ({
          alias: aliasByName.get(blocker.employee.display_name) ?? 'other-unmapped',
          date: blocker.day,
          kind: blocker.kind,
          hasResolutionLink: Boolean(blocker.resolution),
        })),
      }
      item.approval = {
        status_present: Boolean(approval.status),
        client_final_locked: approval.status.includes('مقفل'),
        path_present: Boolean(approval.path),
        completed_approval_present: Boolean(approval.completed),
        change_record_present: Boolean(approval.changes),
      }
      if (readiness.ready) {
        item.sheetStatus = approval.status.includes('مقفل') ? 'client_final_locked' : 'open_or_unmaterialised'
        item.verdict = 'PASS'
      } else {
        item.verdict = 'BLOCKED'
        const e20UnpairedListGap = readiness.blockers.some((blocker) =>
          aliasByName.get(blocker.employee.display_name) === 'E20' && blocker.kind === 'unpaired_punch',
        )
        item.failureClass = e20UnpairedListGap ? 'product' : 'uncertain'
        item.note = e20UnpairedListGap
          ? 'T-2 links directly to the open E20 T-7 item, but neither site-scoped nor unfiltered T-7 lists include it; no E20 punch was changed.'
          : 'T-2 is blocked by unresolved input/review items for other cohort employees; no product fault is concluded without a source-backed decision.'
      }
    } catch (error) {
      item.verdict = 'FAIL'
      item.failureClass = 'harness'
      item.failure = error instanceof Error ? error.message.replace(/[^\u0600-\u06ffA-Za-z0-9 .,:;()/_-]/g, '').slice(0, 500) : 'Unknown error'
    }
    output.push(item)
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/system/e20-final-sheet-readiness.json`, `${JSON.stringify({ build_commit: buildCommit, actor_role: 'department_preparer', source: 'read-only T-2 readiness and approval-strip actions; no sheet materialization or sign action', scope: 'all 31 July department days; E20 identity mapped in memory', dates: output }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ build_commit: buildCommit, dates: output.map((item) => ({ date: item.date, verdict: item.verdict, blockerCount: (item.readiness as { blockerCount?: number } | undefined)?.blockerCount, blockers: (item.readiness as { blockers?: unknown[] } | undefined)?.blockers }))})}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

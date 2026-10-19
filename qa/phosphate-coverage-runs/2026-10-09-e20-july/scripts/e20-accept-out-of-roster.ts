// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'
import { t2 } from '@tajwal/e2e/actions'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const outputPath = `${runDir}/data/out-of-roster-decisions.json`
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('E20 sheet decisions refuse a non-E20 QA database.')
const reference = JSON.parse(readFileSync(`${worktree}/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json`, 'utf8')) as {
  employees: Array<{ alias?: { value?: string }; name?: { value?: string } }>
}
const nameByAlias = new Map(reference.employees.flatMap((item) =>
  item.alias?.value && item.name?.value ? [[item.alias.value, item.name.value] as const] : [],
))
const readiness = JSON.parse(readFileSync(`${runDir}/data/e20-sheet-preflight.json`, 'utf8')) as {
  dates: Array<{ date: string; readiness?: { blockers?: Array<{ alias?: string; kind: string; date: string }> } }>
}
const targets = readiness.dates.flatMap((day) => (day.readiness?.blockers ?? []).flatMap((blocker) =>
  blocker.kind === 'out_of_roster_not_accepted' && blocker.alias && nameByAlias.has(blocker.alias)
    ? [{ alias: blocker.alias, date: day.date, name: nameByAlias.get(blocker.alias)! }]
    : [],
))
const uniqueTargets = [...new Map(targets.map((item) => [`${item.alias}|${item.date}`, item])).values()]
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })

function save(items: Array<Record<string, unknown>>) {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify({ build_commit: buildCommit, actor_role: 'project_manager_reviewer', screen: 'T-2', decision: 'accept_out_of_roster', business_reason: 'T-2 acceptance credits the existing imported work from zero to measured grid hours; raw punch and segment data are not edited.', items }, null, 2)}\n`, { mode: 0o600 })
}

try {
  const page = await loginAs(context, 'U-140', config)
  const previous = existsSync(outputPath)
    ? (JSON.parse(readFileSync(outputPath, 'utf8')) as { items?: Array<Record<string, unknown>> }).items ?? []
    : []
  const results = [...previous]
  const completed = new Set(results.map((item) => `${item.alias}|${item.date}`))
  for (const target of uniqueTargets) {
    const key = `${target.alias}|${target.date}`
    if (completed.has(key)) continue
    const scope = { date: target.date, site: 'الفوسفات — الشيدية', department: 'الفوسفات' }
    const before = await t2.readDailySheetGridCell(page, { ...scope, worker: target.name }, { config })
    if (!before.recordPresent || !before.segmentCount) throw new Error(`${target.alias} ${target.date} has no captured segment record; out-of-roster acceptance was not submitted.`)
    const accepted = await t2.acceptOutOfRosterViaDailySheet(page, {
      worker: target.name, date: target.date, siteName: 'الفوسفات — الشيدية', departmentName: 'الفوسفات',
    }, { config })
    if (accepted.status < 200 || accepted.status >= 300 || !accepted.acceptedVisible) {
      throw new Error(`${target.alias} ${target.date} out-of-roster acceptance did not read back in T-2.`)
    }
    const after = await t2.readDailySheetGridCell(page, { ...scope, worker: target.name }, { config })
    const rawSegmentCountUnchanged = before.segmentCount === after.segmentCount
    const creditedHoursChanged = before.hours !== after.hours
    const item = {
      alias: target.alias, date: target.date, kind: 'out_of_roster_not_accepted',
      decision: 'accept_out_of_roster', httpStatus: accepted.status, acceptedVisible: accepted.acceptedVisible,
      before: { hours: before.hours, segmentCount: before.segmentCount },
      after: { hours: after.hours, segmentCount: after.segmentCount },
      rawSegmentCountUnchanged, creditedHoursChanged,
      businessReason: `T-2 accepted the captured out-of-roster work; grid hours changed from ${before.hours} to ${after.hours} while the raw segment count stayed ${before.segmentCount}.`,
    }
    results.push(item)
    completed.add(key)
    save(results)
  }
  process.stdout.write(`${JSON.stringify({ build_commit: buildCommit, decisionCount: results.length, decisions: results.map(({ alias, date, kind, decision, httpStatus, rawSegmentCountUnchanged, creditedHoursChanged }) => ({ alias, date, kind, decision, httpStatus, rawSegmentCountUnchanged, creditedHoursChanged }))})}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

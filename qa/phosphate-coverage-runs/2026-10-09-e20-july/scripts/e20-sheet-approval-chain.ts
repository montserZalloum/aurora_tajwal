// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { c1, t2, t16 } from '@tajwal/e2e/actions'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('Daily-sheet chain refuses a non-E20 QA database.')

const preflight = JSON.parse(readFileSync(`${runDir}/data/e20-sheet-preflight.json`, 'utf8')) as {
  build_commit: string
  dates: Array<{ date: string; verdict: string }>
}
if (preflight.build_commit !== buildCommit) throw new Error('Daily-sheet chain build does not match the preflight evidence.')
const attendance = JSON.parse(readFileSync(`${runDir}/data/e20-classifier-preflight.json`, 'utf8')) as {
  build_commit: string
  days: Array<{ date: string; raw_punches: number }>
}
if (attendance.build_commit !== buildCommit) throw new Error('Daily-sheet chain build does not match the classifier evidence.')
const e20Dates = new Set(attendance.days.filter((day) => day.raw_punches > 0).map((day) => day.date))
const dates = preflight.dates.filter((item) => item.verdict === 'PASS' && e20Dates.has(item.date)).map((item) => item.date)
const scope = { site: 'الفوسفات — الشيدية', department: 'الفوسفات' }
const client = 'شركة مناجم الفوسفات الأردنية'
const roles = [
  { alias: 'U-121', role: 'department_preparer' },
  { alias: 'U-112', role: 'department_head' },
  { alias: 'U-133', role: 'hr' },
  { alias: 'CR-E20-1', login: 'qa-e20-july-client2', role: 'external_client_rep' },
] as const
const browser = await launchBrowser(config)
const contexts = await Promise.all(roles.map((actor) => createContext(browser, { config, userId: 'login' in actor ? actor.login : actor.alias })))
const pages: Array<Awaited<ReturnType<typeof loginAs>>> = []
let output: Array<Record<string, unknown>> = []
try {
  if (existsSync(`${runDir}/data/daily-sheets-july.json`)) {
    output = (JSON.parse(readFileSync(`${runDir}/data/daily-sheets-july.json`, 'utf8')) as { sheets?: Array<Record<string, unknown>> }).sheets ?? []
  }
  for (let index = 0; index < roles.length; index += 1) {
    const actor = roles[index]!
    pages.push(await loginAs(contexts[index]!, 'login' in actor ? actor.login : actor.alias, config, index === 3 ? 'external' : 'staff'))
  }

  function save() {
    mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
    writeFileSync(`${runDir}/data/daily-sheets-july.json`, `${JSON.stringify({
      build_commit: buildCommit,
      database: config.expectedDb,
      route: 'T-2 → T-16 → C-1',
      actors: roles.map(({ alias, role }) => ({ alias, role })),
      sheets: output,
    }, null, 2)}\n`, { mode: 0o600 })
  }
  const byDate = new Map(output.map((row) => [String(row.date), row]))
  for (const date of dates) {
    let row = byDate.get(date)
    if (!row) {
      row = { date, case: `PHOSPHATE department day ${date}`, e20_in_scope: true, stages: [] }
      output.push(row)
      byDate.set(date, row)
    }
    const stages = (row.stages as Array<Record<string, unknown>> | undefined) ?? []
    row.stages = stages
    const existing = new Set(stages.map((stage) => String(stage.stage)))
    const key = { ...scope, date }

    async function runStage(stage: string, action: () => Promise<unknown>): Promise<boolean> {
      if (existing.has(stage)) return stages.find((item) => item.stage === stage)?.verdict === 'PASS'
      try {
        const result = await action() as { status?: unknown }
        const status = typeof result.status === 'number' ? result.status : null
        const pass = status !== null && status >= 200 && status < 300
        stages.push({ stage, http_status: status, verdict: pass ? 'PASS' : 'FAIL', ...(pass ? {} : { failure_class: 'product' }) })
        save()
        return pass
      } catch (error) {
        const candidate = error as { kind?: unknown; status?: unknown; name?: unknown }
        const kind = typeof candidate.kind === 'string' ? candidate.kind : typeof candidate.name === 'string' ? candidate.name : 'UnknownError'
        const failureClass = kind === 'HarnessError' || kind === 'SELECTOR_NOT_FOUND' || kind === 'TIMEOUT' || kind === 'NAVIGATION' ? 'harness'
          : kind === 'ProductError' || kind === 'API_NON_2XX' || kind === 'VISIBLE_ERROR' || typeof candidate.status === 'number' ? 'product'
            : 'uncertain'
        stages.push({ stage, verdict: 'FAIL', failure_class: failureClass, error_kind: kind, ...(typeof candidate.status === 'number' ? { http_status: candidate.status } : {}) })
        row!.failure_stage = stage
        row!.failure_class = failureClass
        save()
        return false
      }
    }

    const prep = pages[0]!
    const readiness = await t2.readDailySheetReadiness(prep, key, { config, evidence: 'none' })
    row.readiness = { ready: readiness.ready, blocker_count: readiness.blockers.length }
    if (!readiness.ready) {
      row.verdict = 'BLOCKED'
      row.failure_class = 'uncertain'
      save()
      continue
    }
    let proceed = await runStage('preparer_sign_send', () => t2.signAndSend(prep, { ...key, route: ['رئيس القسم'] }, { config, evidence: 'none' }))
    if (proceed) proceed = await runStage('department_head_to_hr', () => t16.approve(pages[1]!, { ...key, client, route: ['الموارد البشرية'] }, { config, evidence: 'none' }))
    if (proceed) proceed = await runStage('hr_to_client', () => t16.approve(pages[2]!, { ...key, client, route: ['ممثل العميل'] }, { config, evidence: 'none' }))
    if (proceed) proceed = await runStage('client_final', () => c1.approveSheet(pages[3]!, { date, department: scope.department, route: 'final' }, { config, evidence: 'none' }))
    if (proceed) {
      const strip = await t2.readApprovalStrip(prep, key, { config, evidence: 'none' })
      const locked = strip.status.includes('مقفل')
      row.final_readback = { locked, status: strip.status, client_complete: strip.completed.includes('ممثل العميل') }
      row.verdict = locked ? 'PASS' : 'FAIL'
      if (!locked) row.failure_class = 'product'
    } else {
      row.verdict = 'FAIL'
      row.failure_class ??= stages.at(-1)?.failure_class ?? 'uncertain'
    }
    save()
    process.stdout.write(`${JSON.stringify({ date, verdict: row.verdict, failure_class: row.failure_class ?? null, stages })}\n`)
  }
  save()
  process.stdout.write(`${JSON.stringify({ attempted_dates: dates.length, completed_dates: output.filter((row) => row.verdict === 'PASS').length, build_commit: buildCommit })}\n`)
} finally {
  for (const context of contexts) await closeContext(context)
  await browser.close()
}

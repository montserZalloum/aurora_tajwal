// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Carry currently-ready P2 blocker dates through their normal approval chain.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { c1, t16, t2 } from '@tajwal/e2e/actions'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'

const worktree = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e20'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim()
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('P2 blocker sheet chain refuses a non-E20 QA clone.')

const readiness = JSON.parse(readFileSync(`${runDir}/system/e20-p2-blocker-readiness.json`, 'utf8')) as {
  build_commit: string
  dates: Array<{ date: string; verdict: string }>
}
if (readiness.build_commit !== buildCommit) throw new Error('T-2 blocker readiness belongs to a different build.')
const dates = readiness.dates.filter((row) => row.verdict === 'READY').map((row) => row.date)
const scope = { site: 'الفوسفات — الشيدية', department: 'الفوسفات' }
const client = 'شركة مناجم الفوسفات الأردنية'
const roles = [
  { login: 'U-121', role: 'department_preparer' },
  { login: 'U-112', role: 'department_head' },
  { login: 'U-133', role: 'hr' },
  { login: 'qa-e20-july-client2', role: 'external_client_rep' },
] as const
const browser = await launchBrowser(config)
const contexts = await Promise.all(roles.map((actor) => createContext(browser, { config, userId: actor.login })))
const pages: Array<Awaited<ReturnType<typeof loginAs>>> = []
const output: Array<Record<string, unknown>> = []
function httpStatus(result: unknown): number | null {
  const status = (result as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : null
}
function errorResult(error: unknown) {
  const candidate = error as { kind?: unknown; status?: unknown }
  const kind = typeof candidate.kind === 'string' ? candidate.kind : error instanceof Error ? error.name : 'UnknownError'
  const classification = ['HarnessError', 'SELECTOR_NOT_FOUND', 'TIMEOUT', 'NAVIGATION'].includes(kind) ? 'harness'
    : ['ProductError', 'API_NON_2XX', 'VISIBLE_ERROR'].includes(kind) || typeof candidate.status === 'number' ? 'product' : 'uncertain'
  return { class: classification, error_kind: kind, ...(typeof candidate.status === 'number' ? { http_status: candidate.status } : {}) }
}
function save() {
  writeFileSync(`${runDir}/data/e20-p2-blocker-sheet-decisions.json`, `${JSON.stringify({
    build_commit: buildCommit,
    database: config.expectedDb,
    route: 'T-2 → T-16 → C-1',
    actors: roles.map(({ login, role }) => ({ alias: login === 'qa-e20-july-client2' ? 'CR-E20-1' : login, role })),
    dates: output,
  }, null, 2)}\n`, { mode: 0o600 })
}

try {
  for (let index = 0; index < roles.length; index += 1) {
    const actor = roles[index]!
    pages.push(await loginAs(contexts[index]!, actor.login, config, index === 3 ? 'external' : 'staff'))
  }
  for (const date of dates) {
    const key = { ...scope, date }
    const row: Record<string, unknown> = { date, source: 'P-2 unapproved_days blocker', e20_identity: 'not stored' }
    output.push(row)
    try {
      const strip = await t2.readApprovalStrip(pages[0]!, key, { config, evidence: 'none' })
      const alreadyLocked = strip.status.includes('مقفل')
      row.already_locked = alreadyLocked
      if (!alreadyLocked) {
        const prepared = await t2.signAndSend(pages[0]!, { ...key, route: ['رئيس القسم'] }, { config, evidence: 'none' })
        row.preparer_http_status = httpStatus(prepared)
        if (httpStatus(prepared) === null || httpStatus(prepared)! < 200 || httpStatus(prepared)! >= 300) throw new Error('preparer refusal')
        const departmentApproval = await t16.approve(pages[1]!, { ...key, client, route: ['الموارد البشرية'] }, { config, evidence: 'none' })
        row.department_head_http_status = httpStatus(departmentApproval)
        if (httpStatus(departmentApproval) === null || httpStatus(departmentApproval)! < 200 || httpStatus(departmentApproval)! >= 300) throw new Error('department head refusal')
        const hrApproval = await t16.approve(pages[2]!, { ...key, client, route: ['ممثل العميل'] }, { config, evidence: 'none' })
        row.hr_http_status = httpStatus(hrApproval)
        if (httpStatus(hrApproval) === null || httpStatus(hrApproval)! < 200 || httpStatus(hrApproval)! >= 300) throw new Error('HR refusal')
        const clientApproval = await c1.approveSheet(pages[3]!, { date, department: scope.department, route: 'final' }, { config, evidence: 'none' })
        row.client_http_status = httpStatus(clientApproval)
        if (httpStatus(clientApproval) === null || httpStatus(clientApproval)! < 200 || httpStatus(clientApproval)! >= 300) throw new Error('client refusal')
      }
      const finalStrip = await t2.readApprovalStrip(pages[0]!, key, { config, evidence: 'none' })
      row.final_locked = finalStrip.status.includes('مقفل')
      row.verdict = row.final_locked ? 'PASS' : 'FAIL'
      if (!row.final_locked) row.class = 'product'
    } catch (error) {
      row.verdict = 'FAIL'
      Object.assign(row, errorResult(error))
    }
    save()
    process.stdout.write(`${JSON.stringify(row)}\n`)
  }
  process.stdout.write(`${JSON.stringify({ build_commit: buildCommit, attempted_dates: dates.length, completed_dates: output.filter((row) => row.verdict === 'PASS').length })}\n`)
} finally {
  for (const context of contexts) await closeContext(context)
  await browser.close()
}

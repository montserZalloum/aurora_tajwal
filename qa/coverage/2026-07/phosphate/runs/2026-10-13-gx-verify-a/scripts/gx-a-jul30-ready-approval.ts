import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { t2, t16, c1 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('July 30 ready-day flow refuses a non-main gx-qa-a database.')
const worktree = resolve(process.env.TAJWAL_E2E_WORKTREE ?? process.cwd())
const runDir = resolve(config.runDir)
const dataDir = resolve(runDir, 'data')
const outDir = resolve(worktree, 'lanes-gx/qa-a/client-approvals')
const outputPath = resolve(dataDir, 'gx-a-jul30-ready-approval.json')
const lanePath = resolve(outDir, 'gx-a-jul30-ready-approval.json')
const date = '2026-07-30'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const client = 'شركة مناجم الفوسفات الأردنية'
const helperLogin = 'gx-a-u171h2'
const staffPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
const invitedPassword = process.env.INVITED_USER_PASSWORD ?? ''
if (!staffPassword || !invitedPassword) throw new HarnessError('CONFIGURATION', 'Staff and invited QA credentials must be configured; values are never logged.')

type Failure = { class: string; kind: string }
function failure(error: unknown): Failure {
  if (error instanceof ProductError) return { class: 'product', kind: error.kind }
  if (error instanceof HarnessError) return { class: 'harness', kind: error.kind }
  return { class: 'uncertain', kind: error instanceof Error ? error.name : 'UnknownError' }
}
function statusOf(value: unknown): number | null {
  const status = (value as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : null
}
const result: Record<string, unknown> = {
  case: 'Newly ready July 30 sheet through existing approval actions', database: config.expectedDb,
  actorAliases: { preparer: 'U-121', departmentHead: 'U-112', hr: 'U-133', clientRepresentative: 'U171h2' },
  date, steps: [] as Array<Record<string, unknown>>,
}
function save(): void {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  const data = `${JSON.stringify(result, null, 2)}\n`
  writeFileSync(outputPath, data, { mode: 0o600 })
  writeFileSync(lanePath, data, { mode: 0o600 })
}
function record(stage: string, started: number, httpStatus: number | null, error?: unknown, uiState?: { status: string; signEnabled: boolean }): boolean {
  const pass = !error && (uiState ? uiState.status === 'open' && uiState.signEnabled : httpStatus !== null && httpStatus >= 200 && httpStatus < 300)
  const step: Record<string, unknown> = { stage, status: pass ? 'PASS' : 'NON_PASS', durationMs: Math.round(performance.now() - started), httpStatus }
  if (uiState) Object.assign(step, { responseKind: 'UI state', uiState })
  if (error) Object.assign(step, failure(error))
  else if (!pass) Object.assign(step, { class: 'uncertain', kind: 'HTTP_STATUS_MISSING_OR_NON_2XX' })
  ;(result.steps as Array<Record<string, unknown>>).push(step)
  save()
  return pass
}

const existing = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('sheetStatus', ds.status, 'approvalState', ai.state)), '[]'::json)::text
  FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
  WHERE ds.sheet_date=DATE '2026-07-30'
    AND ds.department_id=(SELECT id FROM department WHERE name_ar='الفوسفات' LIMIT 1)
`, { name: 'gx-a-jul30-before-state', config }).result) as Array<{ sheetStatus: string; approvalState: string }>
if (existing.some((row) => row.approvalState === 'completed')) {
  result.status = 'SKIPPED_ALREADY_COMPLETED'
  result.beforeState = existing.map((row) => ({ sheetStatus: row.sheetStatus, approvalState: row.approvalState }))
  save()
  process.stdout.write(`${JSON.stringify({ status: result.status, steps: 0 })}\n`)
} else {
  const browser = await launchBrowser(config)
  const actors = [
    { id: 'U-121', alias: 'U-121' },
    { id: 'U-112', alias: 'U-112' },
    { id: 'U-133', alias: 'U-133' },
    { id: helperLogin, alias: 'U171h2' },
  ] as const
  const contexts = await Promise.all(actors.map(({ id }) => createContext(browser, { config, userId: id })))
  try {
    const pages = [] as Awaited<ReturnType<typeof loginAs>>[]
    for (let i = 0; i < actors.length; i += 1) {
      const isClient = actors[i]!.alias === 'U171h2'
      process.env.SEED_DEFAULT_PASSWORD = isClient ? invitedPassword : staffPassword
      pages.push(await loginAs(contexts[i]!, actors[i]!.id, config, isClient ? 'external' : undefined))
      process.env.SEED_DEFAULT_PASSWORD = staffPassword
    }

    const prep = pages[0]!
    const ready = await t2.readDailySheetReadiness(prep, { date, site, department }, { config })
    result.readiness = { status: 'PASS', ready: ready.ready, signControlPresent: ready.signControlPresent, signDisabled: ready.signDisabled, blockerCount: ready.blockers.length }
    save()
    if (!ready.ready || !ready.signControlPresent || ready.signDisabled) {
      result.status = 'NON_PASS'
      result.failure = { class: 'product', kind: 'JUL30_NOT_READY_OR_NOT_SIGNABLE' }
      save()
    } else {
      const materialiseStart = performance.now()
      try {
        const materialised = await t2.materialiseDailySheetFromT2(prep, { date, site, department }, { config })
        record('t2.materialise', materialiseStart, null, undefined, { status: materialised.status, signEnabled: materialised.signEnabled })
      } catch (error) { record('t2.materialise', materialiseStart, null, error) }

      if ((result.steps as Array<Record<string, unknown>>).at(-1)?.status === 'PASS') {
        const signStart = performance.now()
        try { record('t2.signAndSend', signStart, statusOf(await t2.signAndSend(prep, { date, site, department, route: ['رئيس القسم'] }, { config }))) }
        catch (error) { record('t2.signAndSend', signStart, null, error) }
      }
      if ((result.steps as Array<Record<string, unknown>>).at(-1)?.status === 'PASS') {
        const headStart = performance.now()
        try { record('t16.approve.U112', headStart, statusOf(await t16.approve(pages[1]!, { date, department, client, route: ['الموارد البشرية'] }, { config }))) }
        catch (error) { record('t16.approve.U112', headStart, null, error) }
      }
      if ((result.steps as Array<Record<string, unknown>>).at(-1)?.status === 'PASS') {
        const hrStart = performance.now()
        try { record('t16.approve.U133', hrStart, statusOf(await t16.approve(pages[2]!, { date, department, client, route: ['ممثل العميل'] }, { config }))) }
        catch (error) { record('t16.approve.U133', hrStart, null, error) }
      }
      if ((result.steps as Array<Record<string, unknown>>).at(-1)?.status === 'PASS') {
        const clientStart = performance.now()
        try { record('c1.approveSheet.U171h2', clientStart, statusOf(await c1.approveSheet(pages[3]!, { date, department, month: '2026-07', route: 'final' }, { config }))) }
        catch (error) { record('c1.approveSheet.U171h2', clientStart, null, error) }
      }
      const allPassed = (result.steps as Array<Record<string, unknown>>).length === 5 && (result.steps as Array<Record<string, unknown>>).every((step) => step.status === 'PASS')
      result.status = allPassed ? 'PASS' : 'NON_PASS'
      save()
    }
    process.stdout.write(`${JSON.stringify({ status: result.status, date, steps: result.steps })}\n`)
  } catch (error) {
    result.runFailure = failure(error)
    result.status = 'NON_PASS'
    save()
    process.stdout.write(`${JSON.stringify({ status: result.status, failure: result.runFailure })}\n`)
  } finally {
    process.env.SEED_DEFAULT_PASSWORD = staffPassword
    save()
    for (const context of contexts) await closeContext(context)
    await browser.close()
    rmSync(resolve(runDir, 'auth'), { recursive: true, force: true })
  }
}

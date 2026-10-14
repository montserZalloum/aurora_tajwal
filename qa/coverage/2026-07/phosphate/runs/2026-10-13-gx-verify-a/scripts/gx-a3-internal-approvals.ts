import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { t2, t16 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new HarnessError('CONFIGURATION', 'gx-a3 internal approvals refuse a non-main gx-qa-a database.')
const runDir = resolve(config.runDir)
const outDir = resolve('/Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gx/qa-a3')
const readinessPath = resolve(runDir, 'data/gx-a3-readiness-after-dispositions.json')
const resultPath = resolve(runDir, 'data/gx-a3-internal-approvals.json')
const timingPath = resolve(runDir, 'data/gx-a3-sign-timings.json')
const laneResultPath = resolve(outDir, 'gx-a3-internal-approvals.json')
const laneTimingPath = resolve(outDir, 'gx-a3-sign-timings.json')
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const client = 'شركة مناجم الفوسفات الأردنية'
const readiness = JSON.parse(readFileSync(readinessPath, 'utf8')) as { results?: Array<{ date: string; status: string; ready?: boolean }> }
const dates = (readiness.results ?? []).filter((row) => row.status === 'PASS' && row.ready === true).map((row) => row.date)
if (dates.some((date) => !/^2026-07-\d{2}$/.test(date)) || dates.length === 0) throw new HarnessError('CONFIGURATION', 'gx-a3 requires a valid nonempty ready-date set from its readiness action output.')
const staffPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
if (!staffPassword) throw new HarnessError('CONFIGURATION', 'Staff seed password is required; its value is never logged.')

type Entry = Record<string, unknown> & { date: string }
const results: Entry[] = []
const signTimings: Array<{ date: string; durationMs: number | null; httpStatus: number | null; status: string }> = []
const aliasOf = (value: unknown) => typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
function failure(error: unknown): Record<string, unknown> {
  if (error instanceof ProductError) return { class: 'product', kind: error.kind, ...(error.status ? { httpStatus: error.status } : {}) }
  if (error instanceof HarnessError) return { class: 'harness', kind: error.kind }
  return { class: 'uncertain', kind: error instanceof Error ? error.name : 'UnknownError' }
}
function statusOf(value: unknown): number | null {
  const status = (value as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : null
}
function median(values: number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}
function safeEntry(row: Record<string, unknown>): Record<string, unknown> {
  return { ...row, blockers: Array.isArray(row.blockers) ? (row.blockers as Array<Record<string, unknown>>).map((blocker) => ({ kind: blocker.kind, alias: blocker.alias, day: blocker.day })) : undefined }
}
function save(): void {
  const durations = signTimings.flatMap((row) => row.durationMs === null ? [] : [row.durationMs])
  const summary = {
    case: 'Delta 3 internal stages for source-ready July dates after T-7 fixture disposition',
    database: config.expectedDb,
    model: 'gpt-6-luna/high',
    actorAliases: { preparer: 'U-121', departmentHead: 'U-112', hr: 'U-133' },
    dateCount: dates.length,
    results: results.map(safeEntry),
    signTiming: { count: durations.length, medianMs: median(durations), maxMs: durations.length ? Math.max(...durations) : null, over10s: signTimings.filter((row) => row.durationMs !== null && row.durationMs > 10_000).map((row) => row.date), perSign: signTimings },
    counts: {
      signed: results.filter((row) => (row.sign as Record<string, unknown> | undefined)?.status === 'PASS').length,
      alreadySigned: results.filter((row) => (row.sign as Record<string, unknown> | undefined)?.status === 'SKIPPED_ALREADY_SIGNED').length,
      headApproved: results.filter((row) => (row.departmentHead as Record<string, unknown> | undefined)?.status === 'PASS').length,
      hrApproved: results.filter((row) => (row.hr as Record<string, unknown> | undefined)?.status === 'PASS').length,
      nonPass: results.filter((row) => row.status === 'NON_PASS').length,
    },
  }
  mkdirSync(resolve(runDir, 'data'), { recursive: true, mode: 0o700 })
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  const body = `${JSON.stringify(summary, null, 2)}\n`
  writeFileSync(resultPath, body, { mode: 0o600 })
  writeFileSync(laneResultPath, body, { mode: 0o600 })
  const timing = `${JSON.stringify({ case: 'Delta 3 T-2 sign timing', database: config.expectedDb, actorAlias: 'U-121', signTiming: summary.signTiming }, null, 2)}\n`
  writeFileSync(timingPath, timing, { mode: 0o600 })
  writeFileSync(laneTimingPath, timing, { mode: 0o600 })
}

const currentRows = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'date', to_char(ds.sheet_date, 'YYYY-MM-DD'), 'sheetStatus', ds.status,
    'clientSigned', ds.client_signed_at IS NOT NULL, 'approvalState', ai.state
  ) ORDER BY ds.sheet_date), '[]'::json)::text
  FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id = ds.id
  WHERE ds.sheet_date = ANY(ARRAY[${dates.map((date) => `DATE '${date}'`).join(',')}])
    AND ds.department_id = (SELECT id FROM department WHERE name_ar = 'الفوسفات' LIMIT 1)
`, { name: 'gx-a3-internal-start-state', config }).result) as Array<{ date: string; sheetStatus: string; clientSigned: boolean; approvalState: string }>
const currentByDate = new Map(currentRows.map((row) => [row.date, row]))

const browser = await launchBrowser(config)
const contexts = await Promise.all(['U-121', 'U-112', 'U-133'].map((userId) => createContext(browser, { config, userId })))
try {
  const pages = [] as Awaited<ReturnType<typeof loginAs>>[]
  for (let index = 0; index < contexts.length; index += 1) {
    process.env.SEED_DEFAULT_PASSWORD = staffPassword
    pages.push(await loginAs(contexts[index]!, ['U-121', 'U-112', 'U-133'][index]!, config))
  }

  for (const date of dates) {
    const entry: Entry = { date, status: 'PASS' }
    results.push(entry)
    const prior = currentByDate.get(date)
    if (prior?.approvalState === 'completed' || prior?.clientSigned) {
      entry.sign = { status: 'SKIPPED_ALREADY_SIGNED' }
      entry.departmentHead = { status: 'SKIPPED_ALREADY_ADVANCED' }
      entry.hr = { status: 'SKIPPED_ALREADY_ADVANCED' }
      save()
      continue
    }

    try {
      const dayReadiness = await t2.readDailySheetReadiness(pages[0]!, { date, site, department }, { config })
      entry.readiness = { status: dayReadiness.ready ? 'PASS' : 'BLOCKED', ready: dayReadiness.ready, blockers: dayReadiness.blockers.map((row) => ({ kind: row.kind, alias: aliasOf(row.employee.display_name), day: row.day })) }
      if (!dayReadiness.ready) {
        entry.status = 'BLOCKED_READINESS'
        save()
        continue
      }

      if (dayReadiness.signControlPresent) {
        if (dayReadiness.signDisabled) {
          entry.sign = { status: 'NON_PASS', class: 'product', kind: 'READY_SHEET_SIGN_DISABLED' }
          entry.status = 'NON_PASS'
          save()
          continue
        }
        const materialiseStart = performance.now()
        const materialised = await t2.materialiseDailySheetFromT2(pages[0]!, { date, site, department }, { config })
        entry.materialise = { status: materialised.status === 'open' && materialised.signEnabled ? 'PASS' : 'NON_PASS', responseKind: 'UI state', uiStatus: materialised.status, signEnabled: materialised.signEnabled, durationMs: Math.round(performance.now() - materialiseStart) }
        if ((entry.materialise as Record<string, unknown>).status !== 'PASS') {
          entry.sign = { status: 'NON_PASS', class: 'product', kind: 'MATERIALISE_UI_STATE_MISMATCH' }
          entry.status = 'NON_PASS'
          save()
          continue
        }
        const started = performance.now()
        try {
          const response = await t2.signAndSend(pages[0]!, { date, site, department, route: ['رئيس القسم'] }, { config })
          const httpStatus = statusOf(response)
          const durationMs = Math.round(performance.now() - started)
          const passed = httpStatus !== null && httpStatus >= 200 && httpStatus < 300
          entry.sign = { status: passed ? 'PASS' : 'NON_PASS', httpStatus, durationMs }
          signTimings.push({ date, durationMs, httpStatus, status: passed ? 'PASS' : 'NON_PASS' })
          if (!passed) { entry.status = 'NON_PASS'; save(); continue }
        } catch (error) {
          const durationMs = Math.round(performance.now() - started)
          entry.sign = { status: 'NON_PASS', ...failure(error), durationMs }
          signTimings.push({ date, durationMs, httpStatus: error instanceof ProductError ? error.status ?? null : null, status: 'NON_PASS' })
          entry.status = 'NON_PASS'
          save()
          continue
        }
      } else {
        entry.sign = { status: 'SKIPPED_ALREADY_SIGNED', responseKind: 'locked T-2 UI state' }
      }

      const headInbox = await t16.readInbox(pages[1]!, { client, department, from: date, to: date }, { config })
      if (headInbox.pendingCount > 0) {
        const head = await t16.approve(pages[1]!, { date, department, client, route: ['الموارد البشرية'] }, { config })
        const httpStatus = statusOf(head)
        entry.departmentHead = { status: httpStatus !== null && httpStatus >= 200 && httpStatus < 300 ? 'PASS' : 'NON_PASS', httpStatus }
      } else {
        entry.departmentHead = { status: 'SKIPPED_NOT_PENDING_IN_OWNING_INBOX', pendingCount: 0 }
      }
      if ((entry.departmentHead as Record<string, unknown>).status === 'NON_PASS') { entry.status = 'NON_PASS'; save(); continue }

      const hrInbox = await t16.readInbox(pages[2]!, { client, department, from: date, to: date }, { config })
      if (hrInbox.pendingCount > 0) {
        const hr = await t16.approve(pages[2]!, { date, department, client, route: ['ممثل العميل'] }, { config })
        const httpStatus = statusOf(hr)
        entry.hr = { status: httpStatus !== null && httpStatus >= 200 && httpStatus < 300 ? 'PASS' : 'NON_PASS', httpStatus }
      } else {
        entry.hr = { status: 'SKIPPED_NOT_PENDING_IN_OWNING_INBOX', pendingCount: 0 }
      }
      if ((entry.hr as Record<string, unknown>).status === 'NON_PASS') entry.status = 'NON_PASS'
    } catch (error) {
      entry.status = 'NON_PASS'
      entry.failure = failure(error)
    }
    save()
    process.stdout.write(`${JSON.stringify({ date, status: entry.status, readiness: entry.readiness, sign: entry.sign, departmentHead: entry.departmentHead, hr: entry.hr, failure: entry.failure })}\n`)
  }
  save()
} finally {
  process.env.SEED_DEFAULT_PASSWORD = staffPassword
  save()
  for (const context of contexts) await closeContext(context)
  await browser.close()
  rmSync(resolve(runDir, 'auth'), { recursive: true, force: true })
}

const failures = results.filter((row) => !['PASS', 'BLOCKED_READINESS'].includes(String(row.status)))
process.stdout.write(`${JSON.stringify({ targetReadyDates: dates.length, results: results.length, failed: failures.length })}\n`)
if (failures.length > 0) process.exitCode = 1

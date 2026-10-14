import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { t2, t16 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('July sheet workflow refuses a non-main gx-qa-a database.')
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const client = 'شركة مناجم الفوسفات الأردنية'
const dates = Array.from({ length: 31 }, (_, index) => `2026-07-${String(index + 1).padStart(2, '0')}`)
const staffPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
if (!staffPassword) throw new HarnessError('CONFIGURATION', 'Staff seed password is required; its value is never logged.')

type FailureClass = 'product' | 'harness' | 'environment' | 'uncertain'
function errorSummary(error: unknown): { class: FailureClass; kind: string; httpStatus?: number } {
  if (error instanceof ProductError) return { class: 'product', kind: error.kind, ...(error.status ? { httpStatus: error.status } : {}) }
  if (error instanceof HarnessError) return { class: 'harness', kind: error.kind }
  if (error instanceof Error) return { class: 'uncertain', kind: error.name }
  return { class: 'uncertain', kind: 'UnknownError' }
}
function statusOf(value: unknown): number | null {
  const status = (value as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : null
}
function aliasOf(value: unknown): string | null {
  return typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
}
function median(values: number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

const outputPath = `${config.runDir}/data/july-sheet-workflow.json`
const timingPath = `${config.runDir}/data/july-sign-timings.json`
const output: Record<string, unknown> = {
  case: 'July source-ready daily-sheet internal approval stages',
  database: config.expectedDb,
  actorAliases: { preparer: 'U-121', departmentHead: 'U-112', hr: 'U-133', clientRepresentative: 'U-171b' },
  dates: [] as Array<Record<string, unknown>>,
  clientApproval: { status: 'BLOCKED', class: 'environment', kind: 'CLIENT_CREDENTIAL_SOURCE_UNCONFIGURED', detail: 'No authenticated client actor credential source is configured; no staff credential fallback was used.' },
}
const perSign: Array<{ date: string; durationMs: number | null; httpStatus: number | null; status: string }> = []
function save(): void {
  mkdirSync(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  const durations = perSign.flatMap((row) => row.durationMs === null ? [] : [row.durationMs])
  writeFileSync(timingPath, `${JSON.stringify({
    case: 'G-25 July T-2 sign timing', database: config.expectedDb, actorAlias: 'U-121', perSign,
    summary: { count: durations.length, medianMs: median(durations), maxMs: durations.length ? Math.max(...durations) : null, over10s: perSign.filter((row) => row.durationMs !== null && row.durationMs > 10_000).map((row) => row.date) },
  }, null, 2)}\n`, { mode: 0o600 })
}

const browser = await launchBrowser(config)
const users = ['U-121', 'U-112', 'U-133'] as const
const contexts = await Promise.all(users.map((userId) => createContext(browser, { config, userId })))
const pages = [] as Awaited<ReturnType<typeof loginAs>>[]

try {
  for (let index = 0; index < contexts.length; index += 1) {
    process.env.SEED_DEFAULT_PASSWORD = staffPassword
    pages.push(await loginAs(contexts[index]!, users[index]!, config))
  }

  for (const date of dates) {
    const entry: Record<string, unknown> = { date }
    ;(output.dates as Array<Record<string, unknown>>).push(entry)
    try {
      const readiness = await t2.readDailySheetReadiness(pages[0]!, { date, site, department }, { config })
      entry.readiness = readiness.ready ? 'READY' : 'BLOCKED_SOURCE_INPUT'
      entry.blockers = readiness.blockers.map((blocker) => ({ kind: blocker.kind, alias: aliasOf(blocker.employee.display_name), day: blocker.day }))
      if (!readiness.ready) {
        save()
        process.stdout.write(`${JSON.stringify({ date, readiness: entry.readiness, blockerCount: readiness.blockers.length })}\n`)
        continue
      }

      const materialised = await t2.materialiseDailySheetFromT2(pages[0]!, { date, site, department }, { config })
      const uiState = (materialised as { status?: unknown; signEnabled?: unknown })?.status
      const signEnabled = (materialised as { signEnabled?: unknown })?.signEnabled
      const materialisePass = uiState === 'open' && signEnabled === true
      entry.materialise = { status: materialisePass ? 'PASS' : 'NON_PASS', uiState: typeof uiState === 'string' ? uiState : null, signEnabled: signEnabled === true }
      if (!materialisePass) {
        entry.materialise = { status: 'NON_PASS', class: 'product', kind: 'UI_FEEDBACK_MISMATCH', uiState: typeof uiState === 'string' ? uiState : null, signEnabled: signEnabled === true }
        save()
        process.stdout.write(`${JSON.stringify({ date, readiness: entry.readiness, materialise: entry.materialise })}\n`)
        continue
      }

      const signStart = performance.now()
      try {
        const sent = await t2.signAndSend(pages[0]!, { date, site, department, route: ['رئيس القسم'] }, { config })
        const durationMs = Math.round(performance.now() - signStart)
        const signStatus = statusOf(sent)
        const signPass = signStatus !== null && signStatus >= 200 && signStatus < 300
        entry.sign = { status: signPass ? 'PASS' : 'NON_PASS', httpStatus: signStatus, durationMs }
        perSign.push({ date, durationMs, httpStatus: signStatus, status: signPass ? 'PASS' : 'NON_PASS' })
        if (!signPass) {
          save()
          process.stdout.write(`${JSON.stringify({ date, readiness: entry.readiness, materialise: entry.materialise, sign: entry.sign })}\n`)
          continue
        }
      } catch (error) {
        const durationMs = Math.round(performance.now() - signStart)
        const summary = errorSummary(error)
        entry.sign = { status: 'NON_PASS', ...summary, durationMs }
        perSign.push({ date, durationMs, httpStatus: summary.httpStatus ?? null, status: 'NON_PASS' })
        save()
        process.stdout.write(`${JSON.stringify({ date, readiness: entry.readiness, materialise: entry.materialise, sign: entry.sign })}\n`)
        continue
      }

      const head = await t16.approve(pages[1]!, { date, department, client, route: ['الموارد البشرية'] }, { config })
      const headStatus = statusOf(head)
      entry.departmentHead = { status: headStatus !== null && headStatus >= 200 && headStatus < 300 ? 'PASS' : 'NON_PASS', httpStatus: headStatus }
      if (entry.departmentHead.status !== 'PASS') {
        save()
        process.stdout.write(`${JSON.stringify({ date, readiness: entry.readiness, materialise: entry.materialise, sign: entry.sign, departmentHead: entry.departmentHead })}\n`)
        continue
      }

      const hr = await t16.approve(pages[2]!, { date, department, client, route: ['ممثل العميل'] }, { config })
      const hrStatus = statusOf(hr)
      entry.hr = { status: hrStatus !== null && hrStatus >= 200 && hrStatus < 300 ? 'PASS' : 'NON_PASS', httpStatus: hrStatus }
    } catch (error) {
      entry.failure = errorSummary(error)
    }
    save()
    process.stdout.write(`${JSON.stringify({ date, readiness: entry.readiness ?? null, materialise: entry.materialise ?? null, sign: entry.sign ?? null, departmentHead: entry.departmentHead ?? null, hr: entry.hr ?? null, failure: entry.failure ?? null })}\n`)
  }

  const rows = output.dates as Array<Record<string, unknown>>
  ;(output as Record<string, unknown>).summary = {
    datesRead: rows.filter((row) => row.readiness !== undefined).length,
    sourceReadyDates: rows.filter((row) => row.readiness === 'READY').length,
    sourceBlockedDates: rows.filter((row) => row.readiness === 'BLOCKED_SOURCE_INPUT').length,
    preparedSheets: rows.filter((row) => (row.materialise as { status?: string } | undefined)?.status === 'PASS').length,
    successfulSigns: rows.filter((row) => (row.sign as { status?: string } | undefined)?.status === 'PASS').length,
    departmentHeadApprovals: rows.filter((row) => (row.departmentHead as { status?: string } | undefined)?.status === 'PASS').length,
    hrApprovals: rows.filter((row) => (row.hr as { status?: string } | undefined)?.status === 'PASS').length,
    clientApprovals: 0,
    fullyApprovedDates: 0,
  }
  save()
  const durations = perSign.flatMap((row) => row.durationMs === null ? [] : [row.durationMs])
  process.stdout.write(`${JSON.stringify({ summary: output.summary, clientApproval: output.clientApproval, signTiming: { count: durations.length, medianMs: median(durations), maxMs: durations.length ? Math.max(...durations) : null, over10s: perSign.filter((row) => row.durationMs !== null && row.durationMs > 10_000).map((row) => row.date) } })}\n`)
} finally {
  process.env.SEED_DEFAULT_PASSWORD = staffPassword
  save()
  for (const context of contexts) await closeContext(context)
  await browser.close()
  rmSync(`${config.runDir}/auth`, { recursive: true, force: true })
}

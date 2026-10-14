import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { c1 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('July follow-up refuses a non-main gx-qa-a database.')
const worktree = resolve(process.env.TAJWAL_E2E_WORKTREE ?? process.cwd())
const runDir = resolve(config.runDir)
const dataDir = resolve(runDir, 'data')
const outDir = resolve(worktree, 'lanes-gx/qa-a/client-approvals')
const censusPath = resolve(dataDir, 'july-readiness-census.json')
const clientPath = resolve(dataDir, 'july-client-approval-followup.json')
const smokePath = resolve(dataDir, 'gx-a-c1-action-smoke.json')
const finalPath = resolve(outDir, 'gx-a-client-approval-followup.json')
const staffPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
const invitedPassword = process.env.INVITED_USER_PASSWORD ?? ''
const helperLogin = 'gx-a-u171h2'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
if (!staffPassword || !invitedPassword) throw new HarnessError('CONFIGURATION', 'Staff and invited QA credentials must be configured; values are never logged.')

type FailureClass = 'product' | 'harness' | 'environment' | 'uncertain'
function failure(error: unknown): Record<string, unknown> {
  const outer = error instanceof Error ? error : new Error(String(error))
  const cause = outer.cause instanceof Error ? outer.cause : undefined
  return {
    class: error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain' satisfies FailureClass,
    kind: error instanceof ProductError || error instanceof HarnessError ? error.kind : outer.name,
    message: scrub(outer.message),
    causeName: cause?.name ?? null,
    causeMessage: cause ? scrub(cause.message) : null,
  }
}
function scrub(value: string): string {
  return value.replaceAll(staffPassword, '[staff-credential-redacted]')
    .replaceAll(invitedPassword, '[invited-credential-redacted]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email-redacted]')
    .replace(/(token|password|secret)[=: ]+[^\s,;]+/gi, '$1=[redacted]')
}
function alias(value: unknown): string | null {
  return typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
}
function save(path: string, value: unknown): void {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

const census = JSON.parse(readFileSync(censusPath, 'utf8')) as { dates?: Array<{ date?: string; ready?: boolean }> }
const dates = (census.dates ?? []).map((row) => ({ date: String(row.date ?? ''), ready: row.ready === true }))
if (dates.length !== 31 || dates.some((row) => !/^2026-07-\d{2}$/.test(row.date))) {
  throw new HarnessError('CONFIGURATION', 'The July source-readiness census must contain exactly 31 dates.')
}
const readyDates = dates.filter((row) => row.ready).map((row) => row.date)
const notReadyDates = dates.filter((row) => !row.ready).map((row) => row.date)
const current = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'date', to_char(ds.sheet_date, 'YYYY-MM-DD'),
    'state', ai.state,
    'clientSigned', ds.client_signed_at IS NOT NULL
  ) ORDER BY ds.sheet_date), '[]'::json)::text
  FROM daily_sheet ds
  JOIN approval_instance ai ON ai.daily_sheet_id = ds.id
  WHERE ds.sheet_date >= DATE '2026-07-01' AND ds.sheet_date < DATE '2026-08-01'
    AND ds.department_id = (SELECT id FROM department WHERE name_ar = 'الفوسفات' LIMIT 1)
`, { name: 'gx-a-client-followup-before-state', config }).result) as Array<{ date: string; state: string; clientSigned: boolean }>
const currentByDate = new Map(current.map((row) => [row.date, row]))

const clientResult: Record<string, unknown> = {
  case: 'July client approval follow-up after shared C-1 action hardening',
  database: config.expectedDb,
  helperAlias: 'U171h2',
  readyDates: readyDates.length,
  results: [] as Array<Record<string, unknown>>,
}
const smokeResult: Record<string, unknown> = {
  case: 'Shared C-1 actions: month read, daily reads, and client approvals',
  database: config.expectedDb,
  actorAlias: 'U171h2',
  monthRead: null as unknown,
  dateReads: [] as Array<Record<string, unknown>>,
  approvals: [] as Array<Record<string, unknown>>,
}
const saveAll = () => {
  save(clientPath, clientResult)
  save(smokePath, smokeResult)
  save(finalPath, { client: clientResult, smoke: smokeResult })
}

const browser = await launchBrowser(config)
const clientContext = await createContext(browser, { config, userId: helperLogin })
try {
  process.env.SEED_DEFAULT_PASSWORD = invitedPassword
  const clientPage = await loginAs(clientContext, helperLogin, config, 'external')
  process.env.SEED_DEFAULT_PASSWORD = staffPassword
  const monthStarted = performance.now()
  const month = await c1.readClientSheets(clientPage, { month: '2026-07', department }, { config })
  const monthRows = (month as { rows?: Array<{ hasApprove?: boolean }> }).rows ?? []
  smokeResult.monthRead = {
    status: 'PASS',
    kind: 'monthly',
    durationMs: Math.round(performance.now() - monthStarted),
    visibleSheets: monthRows.length,
    actionableSheets: monthRows.filter((row) => row.hasApprove).length,
    textOmitted: true,
  }
  saveAll()

  const clientOutcomes = clientResult.results as Array<Record<string, unknown>>
  const smokeReads = smokeResult.dateReads as Array<Record<string, unknown>>
  const smokeApprovals = smokeResult.approvals as Array<Record<string, unknown>>
  for (const date of readyDates) {
    const prior = currentByDate.get(date)
    if (prior?.clientSigned || prior?.state === 'completed') {
      const row = { date, status: 'SKIPPED_ALREADY_APPROVED' }
      clientOutcomes.push(row)
      saveAll()
      continue
    }
    const dateStarted = performance.now()
    try {
      const daily = await c1.readClientSheets(clientPage, { date, department }, { config })
      const rows = (daily as { rows?: Array<{ text?: string; hasApprove?: boolean }> }).rows ?? []
      const dateLabel = `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`
      const targetRow = rows.find((row) => (row.text ?? '').includes(dateLabel))
      const readEvidence = {
        date,
        status: targetRow ? 'PASS' : 'NON_PASS',
        kind: 'daily',
        durationMs: Math.round(performance.now() - dateStarted),
        visibleSheets: rows.length,
        targetDateVisible: Boolean(targetRow),
        actionable: targetRow?.hasApprove === true,
        textOmitted: true,
      }
      smokeReads.push(readEvidence)
      if (!targetRow) throw new HarnessError('SELECTOR_NOT_FOUND', 'The daily C-1 read did not expose the requested date row.')
      saveAll()

      const approval = await c1.approveSheet(clientPage, { date, month: '2026-07', department, route: 'final' }, { config })
      const status = typeof (approval as { status?: unknown }).status === 'number' ? (approval as { status: number }).status : null
      const passed = status !== null && status >= 200 && status < 300
      const outcome = { date, status: passed ? 'PASS' : 'NON_PASS', httpStatus: status }
      clientOutcomes.push(outcome)
      smokeApprovals.push({ ...outcome, via: 'c1.approveSheet' })
    } catch (error) {
      const detail = failure(error)
      clientOutcomes.push({ date, status: 'NON_PASS', ...detail })
      smokeApprovals.push({ date, status: 'NON_PASS', ...detail, via: 'c1.approveSheet' })
    }
    saveAll()
  }
  const approvalRows = clientOutcomes
  clientResult.summary = {
    attemptedReadyDates: readyDates.length,
    passes: approvalRows.filter((row) => row.status === 'PASS').length,
    skippedAlreadyApproved: approvalRows.filter((row) => row.status === 'SKIPPED_ALREADY_APPROVED').length,
    nonPass: approvalRows.filter((row) => row.status === 'NON_PASS').length,
  }
  smokeResult.summary = {
    monthReadPass: (smokeResult.monthRead as { status?: string } | null)?.status === 'PASS',
    dateReads: smokeReads.length,
    dateReadsPassed: smokeReads.filter((row) => row.status === 'PASS').length,
    approvals: smokeApprovals.length,
    approvalsPassed: smokeApprovals.filter((row) => row.status === 'PASS').length,
  }
  saveAll()
} catch (error) {
  clientResult.runFailure = failure(error)
  saveAll()
  throw error
} finally {
  process.env.SEED_DEFAULT_PASSWORD = staffPassword
  saveAll()
  await closeContext(clientContext)
  await browser.close()
  rmSync(resolve(runDir, 'auth'), { recursive: true, force: true })
}

process.stdout.write(`${JSON.stringify({ client: clientResult.summary, smoke: smokeResult.summary })}\n`)

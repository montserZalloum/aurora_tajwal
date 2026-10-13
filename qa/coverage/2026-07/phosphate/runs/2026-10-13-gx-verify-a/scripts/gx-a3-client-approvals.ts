import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { a13, a18, c1 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new HarnessError('CONFIGURATION', 'gx-a3 client approvals refuse a non-main gx-qa-a database.')
const runDir = resolve(config.runDir)
const outDir = resolve('/Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gx/qa-a3')
const readyPath = resolve(runDir, 'data/gx-a3-readiness-after-dispositions.json')
const resultPath = resolve(runDir, 'data/gx-a3-client-approvals.json')
const lanePath = resolve(outDir, 'gx-a3-client-approvals.json')
const client = 'شركة مناجم الفوسفات الأردنية'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const helperLogin = 'gx-a-u171a3'
const helperAlias = 'U171a3'
const helperEmail = `${helperLogin}@example.invalid`
const credentialFile = resolve(process.env.TAJWAL_QA_INVITED_PASSWORD_FILE ?? resolve(process.cwd(), '.env.gx-a3-invited-password'))
const staffPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
const invitedPassword = process.env.INVITED_USER_PASSWORD ?? ''
if (!staffPassword || !invitedPassword) throw new HarnessError('CONFIGURATION', 'Staff and private invited QA credentials must be configured; values are never logged.')
if (!credentialFile.endsWith('.env.gx-a3-invited-password')) throw new HarnessError('CONFIGURATION', 'The invited credential source path must be the private gx-a3 credential file.')

type ResultRow = { date: string; status: string; [key: string]: unknown }
type FailureClass = 'product' | 'harness' | 'environment' | 'uncertain'
function failure(error: unknown): { class: FailureClass; kind: string; httpStatus?: number } {
  if (error instanceof ProductError) return { class: 'product', kind: error.kind, ...(error.status ? { httpStatus: error.status } : {}) }
  if (error instanceof HarnessError) return { class: 'harness', kind: error.kind }
  return { class: 'uncertain', kind: error instanceof Error ? error.name : 'UnknownError' }
}
function statusOf(value: unknown): number | null {
  const status = (value as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : null
}
function save() {
  const results = output.results as ResultRow[]
  const summary = {
    case: 'Delta 3 owning client representative approvals', database: config.expectedDb,
    model: 'gpt-6-luna/high', actorAlias: helperAlias,
    helper: output.helper,
    scope: { client, site, department },
    credentialSourceFile: credentialFile,
    targetDates: dates,
    clientInbox: output.clientInbox,
    results,
    counts: {
      approved: results.filter((row) => row.status === 'PASS').length,
      skippedAlreadyApproved: results.filter((row) => row.status === 'SKIPPED_ALREADY_APPROVED').length,
      nonPass: results.filter((row) => row.status === 'NON_PASS').length,
    },
  }
  mkdirSync(resolve(runDir, 'data'), { recursive: true, mode: 0o700 })
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  const body = `${JSON.stringify(summary, null, 2)}\n`
  writeFileSync(resultPath, body, { mode: 0o600 })
  writeFileSync(lanePath, body, { mode: 0o600 })
}

const readiness = JSON.parse(readFileSync(readyPath, 'utf8')) as { results?: Array<{ date: string; status: string; ready?: boolean }> }
const dates = (readiness.results ?? []).filter((row) => row.status === 'PASS' && row.ready === true).map((row) => row.date)
if (!dates.length || dates.some((date) => !/^2026-07-\d{2}$/.test(date))) throw new HarnessError('CONFIGURATION', 'gx-a3 C-1 approvals need valid ready dates from the post-disposition census.')

const existingState = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'date', to_char(ds.sheet_date, 'YYYY-MM-DD'), 'sheetStatus', ds.status,
    'clientSigned', ds.client_signed_at IS NOT NULL, 'approvalState', ai.state
  ) ORDER BY ds.sheet_date), '[]'::json)::text
  FROM daily_sheet ds JOIN approval_instance ai ON ai.daily_sheet_id = ds.id
  WHERE ds.sheet_date = ANY(ARRAY[${dates.map((date) => `DATE '${date}'`).join(',')}])
    AND ds.department_id = (SELECT id FROM department WHERE name_ar = 'الفوسفات' LIMIT 1)
`, { name: 'gx-a3-client-start-state', config }).result) as Array<{ date: string; sheetStatus: string; clientSigned: boolean; approvalState: string }>
const priorByDate = new Map(existingState.map((row) => [row.date, row]))

const output: Record<string, unknown> = {
  helper: { alias: helperAlias, loginAlias: helperLogin, status: 'not-created', credentialSourceFile: credentialFile },
  clientInbox: null,
  results: [] as ResultRow[],
}
save()
const browser = await launchBrowser(config)
const pmContext = await createContext(browser, { config, userId: 'U-140' })
let inviteContext: Awaited<ReturnType<typeof createContext>> | undefined
let clientContext: Awaited<ReturnType<typeof createContext>> | undefined
try {
  const pmPage = await loginAs(pmContext, 'U-140', config)
  const invitation = await a18.inviteClientRepresentative(pmPage, {
    client,
    displayName: 'QA U171a3',
    email: helperEmail,
    includeInvitationToken: true,
  }, { config })
  if (invitation.status < 200 || invitation.status >= 300 || invitation.accountStatus !== 'invited' || !invitation.userId || !invitation.invitationToken || invitation.login !== helperLogin) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'A-18 did not return the expected fresh QA client representative invitation.', { status: invitation.status })
  }
  output.helper = { alias: helperAlias, loginAlias: helperLogin, status: 'invited', scope: { client, site, department }, credentialSourceFile: credentialFile }
  save()

  inviteContext = await createContext(browser, { config })
  const publicPage = inviteContext.pages()[0] ?? await inviteContext.newPage()
  const activation = await a13.acceptInvitation(publicPage, { userId: invitation.userId, token: invitation.invitationToken, password: invitedPassword }, { config })
  if (activation.status < 200 || activation.status >= 300) throw new ProductError('UI_FEEDBACK_MISMATCH', 'A-13 did not activate the fresh QA representative through the public invitation flow.', { status: activation.status })
  output.helper = { alias: helperAlias, loginAlias: helperLogin, status: 'active', scope: { client, site, department }, credentialSourceFile: credentialFile, activationHttpStatus: activation.status }
  save()

  clientContext = await createContext(browser, { config, userId: helperLogin })
  process.env.SEED_DEFAULT_PASSWORD = invitedPassword
  const clientPage = await loginAs(clientContext, helperLogin, config, 'external')
  process.env.SEED_DEFAULT_PASSWORD = staffPassword
  const inbox = await c1.readClientSheets(clientPage, { month: '2026-07', department }, { config })
  const rows = (inbox as { rows?: Array<{ hasApprove?: boolean }> }).rows ?? []
  const actionableCount = rows.filter((row) => row.hasApprove).length
  if (actionableCount < dates.length) throw new HarnessError('CONFIGURATION', 'The fresh external representative did not see all target ready sheets as actionable.')
  output.clientInbox = { visibleSheets: rows.length, actionableSheets: actionableCount, targetReadyDates: dates.length }
  save()

  const outcomes = output.results as ResultRow[]
  for (const date of dates) {
    const prior = priorByDate.get(date)
    if (prior?.clientSigned || prior?.sheetStatus === 'client_signed' || prior?.approvalState === 'completed') {
      outcomes.push({ date, status: 'SKIPPED_ALREADY_APPROVED', httpStatus: null })
      save()
      continue
    }
    const started = performance.now()
    try {
      const result = await c1.approveSheet(clientPage, { date, month: '2026-07', department, route: 'final' }, { config })
      const httpStatus = statusOf(result)
      outcomes.push({ date, status: httpStatus !== null && httpStatus >= 200 && httpStatus < 300 ? 'PASS' : 'NON_PASS', httpStatus, durationMs: Math.round(performance.now() - started), ...(httpStatus !== null && (httpStatus < 200 || httpStatus >= 300) ? { class: 'uncertain' } : {}) })
    } catch (error) {
      outcomes.push({ date, status: 'NON_PASS', ...failure(error), durationMs: Math.round(performance.now() - started) })
    }
    save()
  }
} catch (error) {
  output.failure = failure(error)
  save()
  throw error
} finally {
  process.env.SEED_DEFAULT_PASSWORD = staffPassword
  save()
  if (clientContext) await closeContext(clientContext)
  if (inviteContext) await closeContext(inviteContext)
  await closeContext(pmContext)
  await browser.close()
  rmSync(resolve(runDir, 'auth'), { recursive: true, force: true })
}
const outcomes = output.results as ResultRow[]
const summary = { targetReadyDates: dates.length, approved: outcomes.filter((row) => row.status === 'PASS').length, skipped: outcomes.filter((row) => row.status === 'SKIPPED_ALREADY_APPROVED').length, nonPass: outcomes.filter((row) => row.status === 'NON_PASS').length, helperStatus: (output.helper as { status?: string }).status }
process.stdout.write(`${JSON.stringify(summary)}\n`)
if (summary.nonPass > 0) process.exitCode = 1

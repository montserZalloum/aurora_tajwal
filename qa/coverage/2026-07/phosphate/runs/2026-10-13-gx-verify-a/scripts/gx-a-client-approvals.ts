import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { a13, a18, c1 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('Client approvals refuse a non-main gx-qa-a database.')

const worktree = resolve(process.env.TAJWAL_E2E_WORKTREE ?? process.cwd())
const runDir = resolve(config.runDir)
const outDir = resolve(worktree, 'lanes-gx/qa-a/client-approvals')
const dataDir = resolve(runDir, 'data')
const resultPath = resolve(outDir, 'gx-a-client-approvals.json')
const censusPath = resolve(runDir, 'data/july-readiness-census.json')
const client = 'شركة مناجم الفوسفات الأردنية'
const department = 'الفوسفات'
const helperLogin = 'gx-a-u171h2'
const helperEmail = `${helperLogin}@example.invalid`
const staffPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
const invitedPassword = process.env.INVITED_USER_PASSWORD ?? ''
if (!staffPassword || !invitedPassword) throw new HarnessError('CONFIGURATION', 'Staff and invited QA credentials must be configured; their values are never logged.')

type FailureClass = 'product' | 'harness' | 'environment' | 'uncertain'
function failure(error: unknown): { class: FailureClass; kind: string; httpStatus?: number } {
  if (error instanceof ProductError) return { class: 'product', kind: error.kind, ...(error.status ? { httpStatus: error.status } : {}) }
  if (error instanceof HarnessError) return { class: 'harness', kind: error.kind }
  if (error instanceof Error) return { class: 'uncertain', kind: error.name }
  return { class: 'uncertain', kind: 'UnknownError' }
}

const census = JSON.parse(readFileSync(censusPath, 'utf8')) as { dates?: Array<{ date?: string; ready?: boolean }> }
const readyDates = (census.dates ?? []).filter((row) => row.ready === true).map((row) => String(row.date ?? ''))
if (readyDates.length !== 21 || readyDates.some((date) => !/^2026-07-\d{2}$/.test(date))) {
  throw new HarnessError('CONFIGURATION', 'The source-ready census must provide exactly 21 July dates.')
}

const existingState = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'date', to_char(ds.sheet_date, 'YYYY-MM-DD'),
    'sheetStatus', ds.status,
    'clientSigned', ds.client_signed_at IS NOT NULL,
    'approvalState', ai.state
  ) ORDER BY ds.sheet_date), '[]'::json)::text
  FROM daily_sheet ds
  JOIN approval_instance ai ON ai.daily_sheet_id = ds.id
  WHERE ds.sheet_date >= DATE '2026-07-01' AND ds.sheet_date < DATE '2026-08-01'
    AND ds.department_id = (SELECT id FROM department WHERE name_ar = 'الفوسفات' LIMIT 1)
`, { name: 'gx-a-client-approval-start-state', config }).result) as Array<{
  date: string; sheetStatus: string; clientSigned: boolean; approvalState: string
}>
const currentByDate = new Map(existingState.map((row) => [row.date, row]))

const result: Record<string, unknown> = {
  case: 'July source-ready client representative approvals',
  database: config.expectedDb,
  client: 'شركة مناجم الفوسفات الأردنية',
  actorAlias: 'U171h2',
  helper: { login: helperLogin, status: 'not-created' },
  census: { readyDates: readyDates.length, blockedDates: 10 },
  results: [] as Array<Record<string, unknown>>,
}
function save(): void {
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
}

const browser = await launchBrowser(config)
const pmContext = await createContext(browser, { config, userId: 'U-140' })
let inviteContext: Awaited<ReturnType<typeof createContext>> | undefined
let clientContext: Awaited<ReturnType<typeof createContext>> | undefined
try {
  const pmPage = await loginAs(pmContext, 'U-140', config)
  const invite = await a18.inviteClientRepresentative(pmPage, {
    client,
    displayName: 'QA U171h2',
    email: helperEmail,
    includeInvitationToken: true,
  }, { config })
  if (invite.status < 200 || invite.status >= 300 || invite.accountStatus !== 'invited' || !invite.userId || !invite.invitationToken) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'A-18 did not return a complete invitation for the QA helper.', { status: invite.status })
  }
  result.helper = { login: invite.login, status: 'invited' }
  save()

  inviteContext = await createContext(browser, { config })
  const publicPage = inviteContext.pages()[0] ?? await inviteContext.newPage()
  const activation = await a13.acceptInvitation(publicPage, {
    userId: invite.userId,
    token: invite.invitationToken,
    password: invitedPassword,
  }, { config })
  if (activation.status < 200 || activation.status >= 300) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'The invited QA helper was not activated through A-13.', { status: activation.status })
  }
  result.helper = { login: invite.login, status: 'active' }
  save()

  clientContext = await createContext(browser, { config, userId: invite.login })
  process.env.SEED_DEFAULT_PASSWORD = invitedPassword
  const clientPage = await loginAs(clientContext, invite.login, config, 'external')
  process.env.SEED_DEFAULT_PASSWORD = staffPassword

  const inbox = await c1.readClientSheets(clientPage, { month: '2026-07', department }, { config })
  const rows = (inbox as { rows?: Array<{ hasApprove?: boolean }> }).rows ?? []
  const actionableCount = rows.filter((row) => row.hasApprove).length
  if (actionableCount < 21) {
    throw new HarnessError('CONFIGURATION', 'The external representative did not see all 21 source-ready sheets as actionable.')
  }
  result.clientInbox = { visibleSheets: rows.length, actionableSheets: actionableCount }
  save()

  const outcomes = result.results as Array<Record<string, unknown>>
  for (const date of readyDates) {
    const prior = currentByDate.get(date)
    const entry: Record<string, unknown> = { date }
    outcomes.push(entry)
    if (prior?.clientSigned || prior?.sheetStatus === 'client_signed' || prior?.approvalState === 'completed') {
      entry.status = 'SKIPPED_ALREADY_APPROVED'
      entry.httpStatus = null
      save()
      continue
    }
    try {
      const approval = await c1.approveSheet(clientPage, { date, month: '2026-07', department, route: 'final' }, { config })
      const status = typeof (approval as { status?: unknown }).status === 'number'
        ? (approval as { status: number }).status
        : null
      entry.status = status !== null && status >= 200 && status < 300 ? 'PASS' : 'NON_PASS'
      entry.httpStatus = status
      if (entry.status !== 'PASS') entry.class = 'uncertain'
    } catch (error) {
      Object.assign(entry, { status: 'NON_PASS', ...failure(error) })
    }
    save()
  }

  const all = outcomes
  result.summary = {
    readyDates: readyDates.length,
    approved: all.filter((row) => row.status === 'PASS').length,
    skippedAlreadyApproved: all.filter((row) => row.status === 'SKIPPED_ALREADY_APPROVED').length,
    nonPass: all.filter((row) => row.status === 'NON_PASS').length,
  }
  save()
} catch (error) {
  result.failure = failure(error)
  save()
  throw error
} finally {
  process.env.SEED_DEFAULT_PASSWORD = staffPassword
  save()
  if (clientContext) await closeContext(clientContext)
  if (inviteContext) await closeContext(inviteContext)
  await closeContext(pmContext)
  await browser.close()
  const authDir = resolve(runDir, 'auth')
  rmSync(authDir, { recursive: true, force: true })
}

process.stdout.write(`${JSON.stringify(result.summary)}\n`)

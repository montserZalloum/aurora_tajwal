import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { a13, a18, c1, t2, t16 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('July sheet workflow refuses a non-main gx-qa-a database.')
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const client = 'شركة مناجم الفوسفات الأردنية'
const dates = Array.from({ length: 31 }, (_, index) => `2026-07-${String(index + 1).padStart(2, '0')}`)
const seedPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
const invitedPasswordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
const invitedPassword = invitedPasswordFile ? readFileSync(invitedPasswordFile, 'utf8').trim() : ''
if (!seedPassword) throw new HarnessError('CONFIGURATION', 'Staff seed password is required; its value is never logged.')
if (invitedPassword.length < 12) throw new HarnessError('CONFIGURATION', 'A separate private QA client password is required; its value is never logged.')

type FailureClass = 'product' | 'harness' | 'environment' | 'uncertain'
function errorSummary(error: unknown): { class: FailureClass; kind: string; httpStatus?: number } {
  if (error instanceof ProductError) return { class: 'product', kind: error.kind, ...(error.status ? { httpStatus: error.status } : {}) }
  if (error instanceof HarnessError) return { class: 'harness', kind: error.kind }
  if (error instanceof Error) return { class: 'uncertain', kind: error.name }
  return { class: 'uncertain', kind: 'UnknownError' }
}
function aliasOf(value: unknown): string | null {
  return typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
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

const outputPath = `${config.runDir}/data/july-sheet-workflow.json`
const timingPath = `${config.runDir}/data/july-sign-timings.json`
const output: Record<string, unknown> = {
  case: 'July source-ready daily-sheet approval',
  database: config.expectedDb,
  actorAliases: { preparer: 'U-121', departmentHead: 'U-112', hr: 'U-133', clientRepresentative: 'U-171h', chainOwner: 'U-140' },
  sourceReadyDateCount: 0,
  sourceBlockedDateCount: 0,
  readyDatesFullyApproved: 0,
  dates: [] as Array<Record<string, unknown>>,
  helper: { actorAlias: 'U-171h', invited: false, accepted: false, offboarded: false },
}
const perSign: Array<{ date: string; durationMs: number | null; httpStatus: number | null; status: string }> = []
function save(): void {
  mkdirSync(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  const durations = perSign.flatMap((row) => row.durationMs === null ? [] : [row.durationMs])
  writeFileSync(timingPath, `${JSON.stringify({
    case: 'G-25 July T-2 sign timing', database: config.expectedDb, actor: 'U-121',
    perSign,
    summary: { count: durations.length, medianMs: median(durations), maxMs: durations.length ? Math.max(...durations) : null, over10s: perSign.filter((row) => row.durationMs !== null && row.durationMs > 10_000).map((row) => row.date) },
  }, null, 2)}\n`, { mode: 0o600 })
}

const browser = await launchBrowser(config)
const users = ['U-121', 'U-112', 'U-133', 'U-140'] as const
const contexts = await Promise.all(users.map((userId) => createContext(browser, { config, userId })))
const pages = [] as Awaited<ReturnType<typeof loginAs>>[]
let clientContext: Awaited<ReturnType<typeof createContext>> | undefined
let clientPage: Awaited<ReturnType<typeof loginAs>> | undefined
let helperLogin = ''
let helperCreated = false

try {
  for (let index = 0; index < contexts.length; index += 1) {
    process.env.SEED_DEFAULT_PASSWORD = seedPassword
    pages.push(await loginAs(contexts[index]!, users[index]!, config))
  }

  helperLogin = `qa-gx-verify-a-u171h-${Date.now().toString(36)}`
  try {
    const invitation = await a18.inviteClientRepresentative(pages[3]!, {
      client,
      displayName: 'QA U171h',
      email: `${helperLogin}@qa.invalid`,
      includeInvitationToken: true,
    }, { config })
    const inviteStatus = statusOf(invitation)
    Object.assign(output.helper as object, { inviteHttpStatus: inviteStatus })
    helperCreated = inviteStatus === 201
    if (inviteStatus !== 201 || invitation.accountStatus !== 'invited' || !invitation.userId || !invitation.invitationToken) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'A-18 did not return a client-linked invitation for U-171h.', { status: inviteStatus ?? undefined })
    }
    ;(output.helper as Record<string, unknown>).invited = true
    const accepted = await a13.acceptInvitation(pages[3]!, {
      userId: invitation.userId,
      token: invitation.invitationToken,
      password: invitedPassword,
    }, { config })
    const acceptStatus = statusOf(accepted)
    ;(output.helper as Record<string, unknown>).acceptHttpStatus = acceptStatus
    if (acceptStatus === null || acceptStatus < 200 || acceptStatus >= 300) {
      throw new ProductError('API_NON_2XX', 'A-13 did not accept the U-171h invitation.', { status: acceptStatus ?? undefined })
    }
    ;(output.helper as Record<string, unknown>).accepted = true
    clientContext = await createContext(browser, { config, userId: helperLogin })
    process.env.SEED_DEFAULT_PASSWORD = invitedPassword
    clientPage = await loginAs(clientContext, helperLogin, config, 'external')
    process.env.SEED_DEFAULT_PASSWORD = seedPassword
    ;(output.helper as Record<string, unknown>).login = 'PASS'
  } catch (error) {
    process.env.SEED_DEFAULT_PASSWORD = seedPassword
    ;(output.helper as Record<string, unknown>).setupFailure = errorSummary(error)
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
        const materialiseStatus = statusOf(materialised)
        entry.materialise = { status: materialiseStatus !== null && materialiseStatus >= 200 && materialiseStatus < 300 ? 'PASS' : 'NON_PASS', httpStatus: materialiseStatus }
        if (entry.materialise.status !== 'PASS') { save(); continue }

        const signStart = performance.now()
        try {
          const sent = await t2.signAndSend(pages[0]!, { date, site, department, route: ['رئيس القسم'] }, { config })
          const durationMs = Math.round(performance.now() - signStart)
          const signStatus = statusOf(sent)
          const signPass = signStatus !== null && signStatus >= 200 && signStatus < 300
          entry.sign = { status: signPass ? 'PASS' : 'NON_PASS', httpStatus: signStatus, durationMs }
          perSign.push({ date, durationMs, httpStatus: signStatus, status: signPass ? 'PASS' : 'NON_PASS' })
          if (!signPass) { save(); continue }
        } catch (error) {
          const durationMs = Math.round(performance.now() - signStart)
          const summary = errorSummary(error)
          entry.sign = { status: 'NON_PASS', ...summary, durationMs }
          perSign.push({ date, durationMs, httpStatus: summary.httpStatus ?? null, status: 'NON_PASS' })
          save()
          continue
        }

        const head = await t16.approve(pages[1]!, { date, department, client, route: ['الموارد البشرية'] }, { config })
        const headStatus = statusOf(head)
        entry.departmentHead = { status: headStatus !== null && headStatus >= 200 && headStatus < 300 ? 'PASS' : 'NON_PASS', httpStatus: headStatus }
        if (entry.departmentHead.status !== 'PASS') { save(); continue }

        const hr = await t16.approve(pages[2]!, { date, department, client, route: ['ممثل العميل'] }, { config })
        const hrStatus = statusOf(hr)
        entry.hr = { status: hrStatus !== null && hrStatus >= 200 && hrStatus < 300 ? 'PASS' : 'NON_PASS', httpStatus: hrStatus }
        if (entry.hr.status !== 'PASS') { save(); continue }

        if (!clientPage) {
          const setupFailure = (output.helper as Record<string, unknown>).setupFailure as { class?: FailureClass; kind?: string } | undefined
          entry.clientApproval = { status: 'BLOCKED', class: setupFailure?.class ?? 'environment', kind: setupFailure?.kind ?? 'EXTERNAL_ACTOR_UNAVAILABLE' }
          save()
          continue
        }

        const before = await c1.readClientSheets(clientPage, { date, department }, { config })
        const actionableBefore = before.rows.filter((row) => row.hasApprove).length
        entry.clientInbox = { sheetCount: before.count, actionableBefore }
        if (actionableBefore !== 1) {
          entry.clientApproval = { status: 'NON_PASS', class: actionableBefore === 0 ? 'product' : 'uncertain', kind: actionableBefore === 0 ? 'UI_FEEDBACK_MISMATCH' : 'SELECTOR_AMBIGUOUS' }
          save()
          continue
        }
        const clientApproval = await c1.approveSheet(clientPage, { date, department, route: 'final' }, { config })
        const clientStatus = statusOf(clientApproval)
        const after = await c1.readClientSheets(clientPage, { date, department }, { config })
        const actionableAfter = after.rows.filter((row) => row.hasApprove).length
        const clientPass = clientStatus !== null && clientStatus >= 200 && clientStatus < 300 && actionableAfter === 0
        entry.clientApproval = { status: clientPass ? 'PASS' : 'NON_PASS', httpStatus: clientStatus, actionableAfter }
        if (clientPass) (output as Record<string, unknown>).readyDatesFullyApproved = Number(output.readyDatesFullyApproved) + 1
      } catch (error) {
        entry.failure = errorSummary(error)
      }
      save()
      process.stdout.write(`${JSON.stringify({ date, readiness: entry.readiness, materialise: entry.materialise ?? null, sign: entry.sign ?? null, departmentHead: entry.departmentHead ?? null, hr: entry.hr ?? null, clientApproval: entry.clientApproval ?? null, failure: entry.failure ?? null })}\n`)
  }

  const completedRows = output.dates as Array<Record<string, unknown>>
  ;(output as Record<string, unknown>).sourceReadyDateCount = completedRows.filter((row) => row.readiness === 'READY').length
  ;(output as Record<string, unknown>).sourceBlockedDateCount = completedRows.filter((row) => row.readiness === 'BLOCKED_SOURCE_INPUT').length

  if (helperCreated) {
    try {
      process.env.SEED_DEFAULT_PASSWORD = seedPassword
      const offboarded = await a18.offboardClientRepresentative(pages[3]!, { login: helperLogin, reason: 'QA monthly approval helper retired' }, { config })
      const offboardStatus = statusOf(offboarded)
      ;(output.helper as Record<string, unknown>).offboardHttpStatus = offboardStatus
      ;(output.helper as Record<string, unknown>).offboarded = offboardStatus !== null && offboardStatus >= 200 && offboardStatus < 300 && offboarded.accountStatus === 'deactivated'
      if (!(output.helper as Record<string, unknown>).offboarded) (output.helper as Record<string, unknown>).offboardFailure = { class: 'product', kind: 'UI_FEEDBACK_MISMATCH' }
    } catch (error) {
      ;(output.helper as Record<string, unknown>).offboardFailure = errorSummary(error)
    }
  }

  const successfulSigns = perSign.filter((row) => row.status === 'PASS').length
  const dateRows = output.dates as Array<Record<string, unknown>>
  ;(output as Record<string, unknown>).summary = {
    datesRead: dateRows.filter((row) => row.readiness !== undefined).length,
    sourceReadyDates: dateRows.filter((row) => row.readiness === 'READY').length,
    sourceBlockedDates: dateRows.filter((row) => row.readiness === 'BLOCKED_SOURCE_INPUT').length,
    signAttempts: perSign.length,
    successfulSigns,
    fullyApprovedDates: output.readyDatesFullyApproved,
    helperRetired: (output.helper as Record<string, unknown>).offboarded === true,
  }
  save()
  const durations = perSign.flatMap((row) => row.durationMs === null ? [] : [row.durationMs])
  process.stdout.write(`${JSON.stringify({ summary: output.summary, helper: { actorAlias: 'U-171h', invited: (output.helper as Record<string, unknown>).invited, accepted: (output.helper as Record<string, unknown>).accepted, offboarded: (output.helper as Record<string, unknown>).offboarded }, signTiming: { count: durations.length, medianMs: median(durations), maxMs: durations.length ? Math.max(...durations) : null, over10s: perSign.filter((row) => row.durationMs !== null && row.durationMs > 10_000).map((row) => row.date) } })}\n`)
} finally {
  process.env.SEED_DEFAULT_PASSWORD = seedPassword
  save()
  if (clientContext) await closeContext(clientContext)
  for (const context of contexts) await closeContext(context)
  await browser.close()
  rmSync(`${config.runDir}/auth`, { recursive: true, force: true })
}

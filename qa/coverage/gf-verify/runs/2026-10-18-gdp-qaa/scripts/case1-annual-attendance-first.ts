import { rmSync } from 'node:fs'
import { p5, t5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../tools/e2e/auth.js'
import { ProductError } from '../../../../../../tools/e2e/errors.js'
import { appendJourneyRow, config, personFor, sqlReadback, nowInAmman, saveShot, temporaryTimesheet, writeData } from './gdp-helpers.js'

const alias = 'D01'
const from = '2026-05-03'
const to = '2026-05-06'
const person = personFor(alias)
const hrLogin = process.env.GDP_HR_PROPOSER_LOGIN
const attendanceLogin = process.env.GDP_ATTENDANCE_LOGIN
if (!hrLogin || !attendanceLogin) throw new Error('Case 1 owner-role login aliases are missing.')

function readbackQuery(): string {
  return `
    WITH target AS (
      SELECT p.id AS person_id,ec.legal_entity_id
        FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
       WHERE p.id='${person.personId}' ORDER BY ec.is_primary DESC,ec.effective_from DESC LIMIT 1
    )
    SELECT json_build_object(
      'alias','${alias}',
      'request',(SELECT json_build_object('status',lr.status,'from',lr.from_date::text,'to',lr.to_date::text,
                       'entitlementDaysTaken',lr.entitlement_days_taken::text,'unpaidDays',lr.unpaid_days::text)
                   FROM leave_request lr JOIN target t ON t.person_id=lr.person_id
                   WHERE lr.from_date=DATE '${from}' AND lr.to_date=DATE '${to}' AND lr.leave_type_id=(
                     SELECT lt.id FROM leave_type lt WHERE lt.legal_entity_id=t.legal_entity_id AND lt.kind='annual' LIMIT 1
                   ) ORDER BY lr.requested_at DESC LIMIT 1),
      'balance',(SELECT json_build_object('asOf',lb.as_of::text,'opening',lb.opening_days::text,'accrued',lb.accrued::text,
                       'taken',lb.taken::text,'adjusted',lb.adjusted::text,'available',lb.available::text)
                   FROM leave_balance lb JOIN target t ON t.person_id=lb.person_id AND t.legal_entity_id=lb.legal_entity_id
                   WHERE lb.leave_type_id=(SELECT lt.id FROM leave_type lt WHERE lt.legal_entity_id=t.legal_entity_id AND lt.kind='annual' LIMIT 1)
                     AND lb.as_of<=DATE '${to}' ORDER BY lb.as_of DESC LIMIT 1),
      'attendance',(SELECT json_agg(json_build_object('date',ar.entry_date::text,'payableSeconds',ar.payable_seconds,'source',ar.source_flag)
                                    ORDER BY ar.entry_date)
                    FROM attendance_record ar JOIN target t ON t.person_id=ar.person_id
                    WHERE ar.entry_date BETWEEN DATE '${from}' AND DATE '2026-05-04'
                      AND ar.voided_by_reattribution IS NULL)
    )::text FROM target
  `
}

function errorParts(error: unknown) {
  const value = error instanceof ProductError ? error.payload : null
  const root = value && typeof value === 'object' && 'error' in value && (value as any).error && typeof (value as any).error === 'object'
    ? (value as any).error as Record<string, unknown>
    : value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return {
    status: error instanceof ProductError ? error.status ?? null : null,
    code: typeof root.code === 'string' ? root.code : null,
    messageAr: typeof root.message_ar === 'string' ? root.message_ar : typeof root.messageAr === 'string' ? root.messageAr : '',
  }
}

const startedAt = nowInAmman()
const beforeBalanceSql = sqlReadback('case1-balance-before', readbackQuery())
const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: hrLogin })
const attendanceContext = await createContext(browser, { config, userId: attendanceLogin })
let screenshots: string[] = []
try {
  const hrPage = await loginAs(hrContext, hrLogin, config)
  const attendancePage = await loginAs(attendanceContext, attendanceLogin, config)
  const before = await p5.readSummary(hrPage, { person: person.jobNumber, asOf: '2026-05-31', leaveType: 'إجازة سنوية' }, { config, evidence: 'none' })
  const attendanceDates = [from, '2026-05-04']
  const csv = temporaryTimesheet(attendanceDates.map((date) => ({ employeeNumber: person.jobNumber, date, in: '08:00', out: '16:00', reason: 'لم تُسجَّل بصمة' })))
  let preview: Awaited<ReturnType<typeof t5.uploadTimesheetReasonPreview>>
  let imported: Awaited<ReturnType<typeof t5.confirmTimesheetImport>>
  try {
    preview = await t5.uploadTimesheetReasonPreview(attendancePage, {
      filePath: csv.filePath, defaultReasonName: 'لم تُسجَّل بصمة', mapping: csv.mapping,
    }, { config, evidence: 'none' })
    screenshots.push(await saveShot(attendancePage, person, 'case1-t5-timesheet-preview'))
    writeData('case1-t5-preview-diagnostic', {
      DERIVED: true, alias,
      status: preview.previewHttpStatus,
      counts: preview.counts,
      rows: preview.rows.map((row) => ({ date: row.entryDate, verdict: row.verdict, errorCodes: row.errorCodes,
        errorMessageAr: row.errorMessageAr?.replaceAll(person.jobNumber, '[person]').replaceAll(person.nameAr, '[person]') ?? null })),
    })
    if (preview.counts.create !== 2 || preview.counts.reject !== 0) throw new Error('T-5 did not preview both derived attendance rows for creation.')
    imported = await t5.confirmTimesheetImport(attendancePage, { config, evidence: 'none' })
  } finally {
    csv.cleanup()
  }
  const attendanceEvidence = {
    route: 'T-5 manual timesheet CSV; device import unavailable and the T-1 editor did not open for the voided legacy rows',
    preview: { status: preview!.previewHttpStatus, rows: preview!.counts.rows, create: preview!.counts.create, reject: preview!.counts.reject },
    confirmation: { status: imported!.httpStatus, created: imported!.counts.created, updated: imported!.counts.updated,
      rejected: imported!.counts.rejected, dates: imported!.rows.map((row) => row.entryDate) },
  }
  screenshots.push(await saveShot(attendancePage, person, 'case1-attendance-first-setup'))

  const created = await p5.createRequest(hrPage, {
    person: person.jobNumber, leaveType: 'إجازة سنوية', from, to,
  }, { config, evidence: 'none' })
  let refusal: Record<string, unknown> = { status: null, code: null, messageAr: '', classifiedAs: 'uncertain' }
  try {
    await p5.approveRequest(hrPage, { person: person.jobNumber, requestId: created.requestId, asOf: '2026-05-31' }, { config, evidence: 'none' })
    refusal = { ...refusal, accepted: true, classifiedAs: 'product' }
  } catch (error) {
    const result = errorParts(error)
    refusal = { ...result, accepted: false, classifiedAs: error instanceof ProductError ? 'product' : 'harness' }
  }
  screenshots.push(await saveShot(hrPage, person, 'case1-annual-conflict-refusal'))
  const afterRequests = await p5.readRequests(hrPage, { person: person.jobNumber, asOf: '2026-05-31' }, { config, evidence: 'none' })
  const ownRequest = afterRequests.find((row) => row.requestId === created.requestId)
  const after = await p5.readSummary(hrPage, { person: person.jobNumber, asOf: '2026-05-31', leaveType: 'إجازة سنوية' }, { config, evidence: 'none' })
  const afterBalanceSql = sqlReadback('case1-balance-after', readbackQuery())
  const messageAr = String(refusal.messageAr ?? '').replaceAll(person.jobNumber, '[person]').replaceAll(person.nameAr, '[person]')
  const dates = [...messageAr.matchAll(/\b2026-05-\d{2}\b/g)].map((match) => match[0])
  const exactlyExpectedDates = dates.length === 2 && dates[0] === from && dates[1] === '2026-05-04'
  const routesPresent = messageAr.includes('خفّض ساعات الأجر') && messageAr.includes('تصحيح إجازة معتمدة')
    && messageAr.includes('موافقة مستخدم ثانٍ')
  const noCodes = !/(?:P|T)-\d+/.test(messageAr)
  const balanceBefore = before.balances[0]
  const balanceAfter = after.balances[0]
  const uiBalanceUnchanged = Boolean(balanceBefore && balanceAfter
    && balanceBefore.opening === balanceAfter.opening && balanceBefore.accrued === balanceAfter.accrued
    && balanceBefore.taken === balanceAfter.taken && balanceBefore.adjusted === balanceAfter.adjusted
    && balanceBefore.available === balanceAfter.available)
  const pass = refusal.accepted === false && refusal.status === 409 && ownRequest?.status === 'requested'
    && exactlyExpectedDates && routesPresent && noCodes && uiBalanceUnchanged
  const result = {
    case: 1, DERIVED: true, alias,
    scenario: { leaveType: 'annual', range: [from, to], attendedWorkdays: [from, '2026-05-04'], cleanDays: ['2026-05-05', '2026-05-06'] },
    attendance: attendanceEvidence,
    approval: { requestStatus: ownRequest?.status ?? 'missing', refusal, datesListed: dates,
      exactlyAttendedDates: exactlyExpectedDates, bothRoutesNamed: routesPresent, noScreenCodes: noCodes },
    balance: { before: balanceBefore ?? null, after: balanceAfter ?? null, unchanged: uiBalanceUnchanged,
      sqlBefore: beforeBalanceSql.path, sqlAfter: afterBalanceSql.path },
    screenshots,
    verdict: pass ? 'PASS' : 'FAIL',
  }
  writeData('case1-annual-attendance-first', result)
  appendJourneyRow({
    startedAt, finishedAt: nowInAmman(), actor: 'HR-1 + attendance manager', screen: 'T-5 → P-5',
    action: 'Create two attended workdays, request DERIVED annual leave over those and two clean days, attempt approval',
    expected: 'Refused with exactly the two attended dates, both corrective routes, no screen codes; request and balance unchanged',
    observed: `${pass ? 'Refused' : 'Unexpected outcome'}; request ${ownRequest?.status ?? 'missing'}; dates ${dates.join(', ') || 'none'}; both routes ${routesPresent}; balance unchanged ${uiBalanceUnchanged}`,
    evidence: [screenshots[0]!, screenshots[1]!, beforeBalanceSql.path, afterBalanceSql.path, 'data/case1-annual-attendance-first.json'],
    verdict: pass ? 'PASS' : 'FAIL',
  })
  process.stdout.write(`${JSON.stringify({ verdict: result.verdict, refusalStatus: refusal.status, refusalCode: refusal.code, dates, routesPresent, noCodes, requestStatus: ownRequest?.status, uiBalanceUnchanged, screenshots })}\n`)
} finally {
  rmSync(authStatePath(hrLogin, config), { force: true })
  rmSync(authStatePath(attendanceLogin, config), { force: true })
  await closeContext(hrContext)
  await closeContext(attendanceContext)
  await browser.close()
}

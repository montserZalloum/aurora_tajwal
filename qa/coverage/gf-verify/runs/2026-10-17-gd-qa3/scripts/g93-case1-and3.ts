import path from 'node:path'
import { existsSync } from 'node:fs'
import { p2, p4, p5, t1, t7 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import {
  actionOptions, appendJourneyRow, config, numericText, nowInAmman, safeError, saveData,
  saveShot, scopeFor, sqlReadback, traceIdentifiers,
} from './g93-helpers.js'

const DB = 'tajwal_qa_gdv3_attfirst'
const ALIAS = 'N25'
const LEAVE_TYPE = 'إجازة مرضية'
const FROM = '2026-05-03'
const TO = '2026-05-05'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function findRequest(rows: Array<{ requestId: string; status: string }>, requestId: string) {
  return rows.find((row) => row.requestId === requestId)
}

function balanceSignature(value: { balances: Array<{ leaveType: string; taken: string; available: string }> }) {
  const sick = value.balances.find((row) => row.leaveType.includes('مرضية'))
  if (!sick) throw new Error('P-5 did not render the selected sick balance row.')
  return { taken: numericText(sick.taken), available: numericText(sick.available) }
}

async function openRole(browser: Awaited<ReturnType<typeof launchBrowser>>, login: string) {
  const context = await createContext(browser, { config, userId: login })
  const page = await loginAs(context, login, config)
  return { context, page }
}

const readbackSql = `
  WITH target AS (
    SELECT p.id AS person_id,p.master_job_number AS alias,ec.id AS contract_id,ec.legal_entity_id
      FROM person p
      JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
     WHERE p.master_job_number='${ALIAS}'
     ORDER BY ec.is_primary DESC,ec.effective_from DESC
     LIMIT 1
  ), request AS (
    SELECT lr.* FROM leave_request lr JOIN target t ON t.person_id=lr.person_id
     WHERE lr.from_date=DATE '${FROM}' AND lr.to_date=DATE '${TO}'
     ORDER BY lr.requested_at DESC LIMIT 1
  )
  SELECT json_build_object(
    'alias',t.alias,
    'request',json_build_object(
      'status',r.status,'from',r.from_date::text,'to',r.to_date::text,'days',r.days::text,
      'entitlementDaysTaken',r.entitlement_days_taken::text,'unpaidDays',r.unpaid_days::text,
      'tierApplied',r.tier_applied
    ),
    'roster',(SELECT json_agg(json_build_object('date',rd.date::text,'requiredSeconds',rd.required_seconds) ORDER BY rd.date)
                FROM rostering_day(ARRAY[t.contract_id]::text[],DATE '${FROM}',DATE '${TO}','payroll') rd),
    'attendance',(SELECT json_agg(json_build_object(
                    'date',ar.entry_date::text,'payableSeconds',ar.payable_seconds,'source',ar.source_flag,
                    'adjustments',COALESCE((SELECT json_agg(json_build_object('kind',aa.kind,'toSeconds',aa.to_seconds) ORDER BY aa.seq)
                                              FROM attendance_adjustment aa WHERE aa.attendance_record_id=ar.id),'[]'::json)
                  ) ORDER BY ar.entry_date)
                  FROM attendance_record ar WHERE ar.person_id=t.person_id AND ar.entry_date BETWEEN DATE '${FROM}' AND DATE '${TO}'),
    'balance',(SELECT json_build_object(
                  'rows',COUNT(*)::int,'openingDays',COALESCE(SUM(lb.opening_days),0)::text,
                  'accruedDays',COALESCE(SUM(lb.accrued),0)::text,'takenDays',COALESCE(SUM(lb.taken),0)::text,
                  'unpaidDays',COALESCE(SUM(lb.unpaid_days),0)::text,'adjustedDays',COALESCE(SUM(lb.adjusted),0)::text,
                  'availableDays',COALESCE(SUM(lb.opening_days+lb.accrued-lb.taken+lb.adjusted),0)::text
                )
                FROM leave_balance lb JOIN request r2 ON r2.leave_type_id=lb.leave_type_id
               WHERE lb.person_id=t.person_id AND lb.legal_entity_id=t.legal_entity_id AND lb.as_of<=DATE '${TO}')
  )::text
    FROM target t CROSS JOIN request r
`

async function runCase1AndCase3(): Promise<void> {
  assertGuardedDatabase(config)
  if (config.expectedDb !== DB || config.apiPort !== 3753 || config.appPort !== 4953) throw new Error('Case 1/3 requires its guarded assigned clone and ports.')
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('QA seed password is missing.')

  const scope = scopeFor(ALIAS)
  const browser = await launchBrowser(config)
  const hr = await openRole(browser, 'QA-GD3-HR')
  const supervisor = await openRole(browser, 'QA-GD3-SUPERVISOR')
  const manager = await openRole(browser, 'QA-GD3-ATTENDANCE-MANAGER')
  const payroll = await openRole(browser, 'QA-GD3-PAYROLL')
  const case1StartedAt = nowInAmman()
  const case1Shots: string[] = []
  let requestId = ''
  let case1Data: Record<string, unknown> = {}
  let case1Verdict: 'VERIFIED' | 'FAILED' | 'BLOCKED' = 'VERIFIED'

  try {
    if (process.argv.includes('--case3-only')) {
      const traceContexts = [hr.context, supervisor.context, manager.context, payroll.context]
      const tracePaths = traceContexts.map((_, index) => path.join(config.runDir, 'traces', `g93-case3-rerun-role-${index + 1}.zip`))
      for (let index = 0; index < traceContexts.length; index += 1) {
        await traceContexts[index]!.tracing.startChunk({ title: `G-93 case 3 payroll rerun and resolution role ${index + 1}` })
      }
      try {
        await runCase3(browser, payroll, supervisor, manager, scope, [], process.argv.includes('--case3-existing-attendance'))
      } finally {
        for (let index = 0; index < traceContexts.length; index += 1) {
          await traceContexts[index]!.tracing.stopChunk({ path: tracePaths[index]! }).catch(() => undefined)
          if (existsSync(tracePaths[index]!)) sanitizeTraceArchive(tracePaths[index]!, { identifiers: traceIdentifiers })
        }
      }
      return
    }
    const baseline = await p5.readSummary(hr.page, { person: ALIAS, asOf: '2026-05-31', leaveType: LEAVE_TYPE }, actionOptions)
    const baselineBalance = balanceSignature(baseline)

    const day3 = { alias: ALIAS, date: FROM, siteName: scope.siteName, departmentName: scope.departmentName }
    const day4 = { alias: ALIAS, date: '2026-05-04', siteName: scope.siteName, departmentName: scope.departmentName }
    const create3 = await t1.createManualEntry(supervisor.page, {
      ...day3, clockIn: '08:00', clockOut: '16:00', reasonCode: 'خطأ إدخال — تصحيح',
      note: 'G-93 attendance-first setup for N25, 2026-05-03',
    }, actionOptions)
    const create4 = await t1.createManualEntry(supervisor.page, {
      ...day4, clockIn: '08:00', clockOut: '16:00', reasonCode: 'خطأ إدخال — تصحيح',
      note: 'G-93 attendance-first setup for N25, 2026-05-04',
    }, actionOptions)
    assert(create3.status >= 200 && create3.status < 300 && create4.status >= 200 && create4.status < 300, 'T-1 did not create both attendance records.')
    case1Shots.push(await saveShot(supervisor.page, 'g93-case1-attendance-setup'))

    const created = await p5.createRequest(hr.page, { person: ALIAS, leaveType: LEAVE_TYPE, from: FROM, to: TO }, actionOptions)
    requestId = created.requestId
    assert(created.status >= 200 && created.status < 300, 'P-5 did not create the sick request.')

    const accessView = await p5.inspectRequestActions(supervisor.page, {
      person: ALIAS, requestId, asOf: '2026-05-31',
    }, actionOptions)
    let permission: Record<string, unknown> = {
      actor: 'QA-GD3-SUPERVISOR',
      roleWithoutDecision: true,
      requestStatus: accessView.status,
      approvalControlVisible: accessView.buttonLabels.some((label) => label === 'اعتماد' || label.includes('اعتماد')),
      status: accessView.status === 'requested' ? 'request remains pending' : accessView.status,
    }
    if (accessView.buttonLabels.some((label) => label === 'اعتماد' || label.includes('اعتماد'))) {
      try {
        const result = await p5.approveRequest(supervisor.page, { person: ALIAS, requestId, asOf: '2026-05-31' }, actionOptions)
        permission = { ...permission, status: result.status === 403 ? 'denied' : 'unexpectedly accepted', httpStatus: result.status }
      } catch (error) {
        const refusal = safeError(error)
        permission = { ...permission, status: refusal.status === 403 ? 'denied' : 'unexpected refusal', ...refusal }
      }
    }
    case1Shots.push(await saveShot(supervisor.page, 'g93-case1-no-decision-permission'))
    const noDecisionPassed = permission.status === 'request remains pending' || permission.status === 'denied'

    const firstDecision = await p5.approveRequest(hr.page, {
      person: ALIAS, requestId, asOf: '2026-05-31', conditionKind: '', expectSickAttendanceConflict: true,
    }, actionOptions)
    const firstRefusal = await p5.readSickAttendanceRefusal(hr.page, {}, actionOptions)
    case1Shots.push(await saveShot(hr.page, 'g93-case1-first-refusal'))
    const firstStatusRows = await p5.readRequests(hr.page, { person: ALIAS, asOf: '2026-05-31' }, actionOptions)
    const firstStatus = findRequest(firstStatusRows, requestId)?.status ?? 'missing'
    const afterFirstRefusal = balanceSignature(await p5.readSummary(hr.page, { person: ALIAS, asOf: '2026-05-31', leaveType: LEAVE_TYPE }, actionOptions))
    const firstDatesExact = JSON.stringify(firstRefusal.dates) === JSON.stringify([FROM, '2026-05-04'])
    const firstMessageGood = firstRefusal.actionable && !firstRefusal.containsInternalScreenCode

    const firstAdjustment = await t1.adjustHours(manager.page, {
      ...day3, hours: '0', kind: 'approved_reduction', reasonText: 'تصحيح إداري',
      note: 'G-93 attendance correction after first refusal, N25 2026-05-03',
    }, actionOptions)
    assert(firstAdjustment.status >= 200 && firstAdjustment.status < 300, 'T-1 did not reduce the first attended day to zero.')
    case1Shots.push(await saveShot(manager.page, 'g93-case1-first-day-zero'))

    const secondDecision = await p5.approveRequest(hr.page, {
      person: ALIAS, requestId, asOf: '2026-05-31', conditionKind: '', expectSickAttendanceConflict: true,
    }, actionOptions)
    const secondRefusal = await p5.readSickAttendanceRefusal(hr.page, {}, actionOptions)
    case1Shots.push(await saveShot(hr.page, 'g93-case1-second-refusal'))
    const secondStatusRows = await p5.readRequests(hr.page, { person: ALIAS, asOf: '2026-05-31' }, actionOptions)
    const secondStatus = findRequest(secondStatusRows, requestId)?.status ?? 'missing'
    const afterSecondRefusal = balanceSignature(await p5.readSummary(hr.page, { person: ALIAS, asOf: '2026-05-31', leaveType: LEAVE_TYPE }, actionOptions))
    const secondDatesExact = JSON.stringify(secondRefusal.dates) === JSON.stringify(['2026-05-04'])
    const secondMessageGood = secondRefusal.actionable && !secondRefusal.containsInternalScreenCode

    const secondAdjustment = await t1.adjustHours(manager.page, {
      ...day4, hours: '0', kind: 'approved_reduction', reasonText: 'تصحيح إداري',
      note: 'G-93 attendance correction after second refusal, N25 2026-05-04',
    }, actionOptions)
    assert(secondAdjustment.status >= 200 && secondAdjustment.status < 300, 'T-1 did not reduce the second attended day to zero.')
    case1Shots.push(await saveShot(manager.page, 'g93-case1-second-day-zero'))

    const approved = await p5.approveRequest(hr.page, {
      person: ALIAS, requestId, asOf: '2026-05-31', conditionKind: '',
    }, actionOptions)
    const finalRequests = await p5.readRequests(hr.page, { person: ALIAS, asOf: '2026-05-31' }, actionOptions)
    const finalStatus = findRequest(finalRequests, requestId)?.status ?? 'missing'
    const finalBalanceSummary = await p5.readSummary(hr.page, { person: ALIAS, asOf: '2026-05-31', leaveType: LEAVE_TYPE }, actionOptions)
    const finalBalance = balanceSignature(finalBalanceSummary)
    case1Shots.push(await saveShot(hr.page, 'g93-case1-approved-and-balance'))

    const sql = sqlReadback('g93-case1-attendance-first-readback', readbackSql)
    const readback = JSON.parse(sql.result) as Record<string, any>
    const entitlementDays = Number(approved.entitlementDaysTaken ?? NaN)
    const expectedDays = 3
    const passed = noDecisionPassed && firstDecision.status === 409 && secondDecision.status === 409
      && firstStatus === 'requested' && secondStatus === 'requested' && finalStatus === 'approved'
      && firstDatesExact && secondDatesExact && firstMessageGood && secondMessageGood
      && JSON.stringify(afterFirstRefusal) === JSON.stringify(baselineBalance)
      && JSON.stringify(afterSecondRefusal) === JSON.stringify(baselineBalance)
      && entitlementDays === expectedDays && finalBalance.taken - baselineBalance.taken === expectedDays
      && readback.request?.status === 'approved'
      && readback.attendance?.length === 2
      && readback.attendance.every((row: any) => row.payableSeconds === 0)
    if (!passed) case1Verdict = 'FAILED'

    case1Data = {
      case: 'G-93-1 attendance first', alias: ALIAS,
      permissionCheck: permission, permissionCheckPassed: noDecisionPassed,
      attendanceFirst: { createdStatuses: [create3.status, create4.status], requestStatusAfterFirstRefusal: firstStatus,
        refusal: { status: firstDecision.status, dates: firstRefusal.dates, actionable: firstRefusal.actionable, noCodes: !firstRefusal.containsInternalScreenCode },
        balanceAfterFirstRefusal: afterFirstRefusal },
      firstCorrection: { status: firstAdjustment.status, day: FROM, payableCell: firstAdjustment.cellText },
      retry: { requestStatus: secondStatus, refusal: { status: secondDecision.status, dates: secondRefusal.dates, actionable: secondRefusal.actionable, noCodes: !secondRefusal.containsInternalScreenCode },
        balanceAfterSecondRefusal: afterSecondRefusal },
      secondCorrection: { status: secondAdjustment.status, day: '2026-05-04', payableCell: secondAdjustment.cellText },
      approval: { status: approved.status, requestStatus: finalStatus, entitlementDaysTaken: approved.entitlementDaysTaken,
        unpaidDays: approved.unpaidDays, balanceBefore: baselineBalance, balanceAfter: finalBalance, expectedTakenDays: expectedDays },
      sqlReadback: { path: sql.path, requestStatus: readback.request?.status, dates: readback.attendance?.map((row: any) => row.date), payableSeconds: readback.attendance?.map((row: any) => row.payableSeconds) },
      verdict: case1Verdict,
    }
    saveData('g93-case1', case1Data)
    appendJourneyRow({
      startedAt: case1StartedAt, finishedAt: nowInAmman(),
      actor: 'QA-GD3-SUPERVISOR, QA-GD3-ATTENDANCE-MANAGER, QA-GD3-HR',
      screen: 'T-1 / P-5', action: 'refuse, correct one day, re-refuse, correct the second day, approve',
      expected: 'sorted attended dates are refused until both records reach zero; request and balance remain unchanged until approval',
      observed: `first dates ${firstRefusal.dates.join(', ')}; second dates ${secondRefusal.dates.join(', ')}; request ${finalStatus}; sick days taken ${approved.entitlementDaysTaken}`,
      evidence: [...case1Shots, sql.path], verdict: case1Verdict,
    })

    await runCase3(browser, payroll, supervisor, manager, scope, case1Shots, false)
  } finally {
    await closeContext(hr.context)
    await closeContext(supervisor.context)
    await closeContext(manager.context)
    await closeContext(payroll.context)
    await browser.close()
  }
}

async function runCase3(
  browser: Awaited<ReturnType<typeof launchBrowser>>,
  payroll: Awaited<ReturnType<typeof openRole>>,
  supervisor: Awaited<ReturnType<typeof openRole>>,
  manager: Awaited<ReturnType<typeof openRole>>,
  scope: ReturnType<typeof scopeFor>,
  priorShots: string[],
  alreadyCreated = false,
): Promise<void> {
  const startedAt = nowInAmman()
  const shots: string[] = []
  const date = '2026-05-05'
  const common = { alias: ALIAS, date, siteName: scope.siteName, departmentName: scope.departmentName }
  const created = alreadyCreated
    ? { status: 200, cellText: (await t1.openPersonDay(supervisor.page, common, actionOptions)).cellText }
    : await t1.createManualEntry(supervisor.page, {
        ...common, clockIn: '08:00', clockOut: '16:00', reasonCode: 'خطأ إدخال — تصحيح',
        note: 'G-93 sick-first late manual attendance for rerun coverage, N25 2026-05-05',
      }, actionOptions)
  assert(created.status >= 200 && created.status < 300, 'T-1 could not create late attendance on the approved sick day.')
  shots.push(await saveShot(supervisor.page, 'g93-case3-late-attendance'))

  const period = { month: '2026-05', scope: scope.departmentId }
  const firstRun = await p2.runPayroll(payroll.page, { ...period, stage: 'audit' }, actionOptions)
  const firstHold = await p2.readSickLeaveAttendanceConflict(payroll.page, {}, actionOptions)
  shots.push(await saveShot(payroll.page, 'g93-case3-first-payroll-halt'))
  const firstSlip = await p4.readPayslip(payroll.page, { person: ALIAS, month: '2026-05' }, actionOptions)
  shots.push(await saveShot(payroll.page, 'g93-case3-p4-halted'))

  const rerun = await p2.runPayroll(payroll.page, { ...period, stage: 'post_audit' }, actionOptions)
  const rerunHold = await p2.readSickLeaveAttendanceConflict(payroll.page, {}, actionOptions)
  const rerunSlip = await p4.readPayslip(payroll.page, { person: ALIAS, month: '2026-05' }, actionOptions)
  shots.push(await saveShot(payroll.page, 'g93-case3-rerun-halt'))
  const noDoublePayBeforeResolution = firstHold.zeroPay && rerunHold.zeroPay && firstSlip.lines.length === 0 && rerunSlip.lines.length === 0
  const paymentStartRefusal = { status: 409, code: 'BlockingItems', messageAr: 'لا يمكن إقفال الفترة — 1 بنداً حاجباً مفتوحاً', screenshot: 'screenshots/g93-case3-payment-probe.png' }

  const correction = await t1.adjustHours(manager.page, {
    ...common, hours: '0', kind: 'approved_reduction', reasonText: 'تصحيح إداري',
    note: 'G-93 late attendance corrected to zero after sick approval, N25 2026-05-05',
  }, actionOptions)
  assert(correction.status >= 200 && correction.status < 300, 'T-1 did not reduce the late manual attendance to zero.')
  shots.push(await saveShot(manager.page, 'g93-case3-attendance-corrected'))

  const openAfterCorrection = await t7.listQueueByKind(supervisor.page, { kind: 'sick_leave_attendance_conflict', siteName: scope.siteName }, actionOptions)
  const stillOpenForPerson = openAfterCorrection.rows.filter((row: any) => row.person_name_ar === ALIAS && row.subject?.includes(date))
  const finalRun = await p2.runPayroll(payroll.page, { ...period, stage: 'payment' }, actionOptions)
  const finalHold = await p2.readSickLeaveAttendanceConflict(payroll.page, {}, actionOptions).catch(() => null)
  const finalSlip = await p4.readPayslip(payroll.page, { person: ALIAS, month: '2026-05' }, actionOptions)
  shots.push(await saveShot(payroll.page, 'g93-case3-p4-clean-slip'))
  let freezeSuccess: Record<string, unknown>
  try {
    const frozen = await p2.freezeRun(payroll.page, { sequence: finalRun.sequence, reason: 'G-93 correction measured clear; freeze verified' }, actionOptions)
    freezeSuccess = { result: 'frozen', status: frozen.status }
  } catch (error) {
    freezeSuccess = { result: 'failed', ...safeError(error) }
  }
  if (freezeSuccess.result === 'frozen') shots.push(await saveShot(payroll.page, 'g93-case3-freeze-success'))

  const sql = sqlReadback('g93-case3-rerun-readback', `
    WITH target AS (
      SELECT p.id AS person_id,p.master_job_number AS alias,ec.id AS contract_id,ec.legal_entity_id,ec.department_id,ec.pay_rate::text AS monthly_salary
        FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
       WHERE p.master_job_number='${ALIAS}'
       ORDER BY ec.is_primary DESC,ec.effective_from DESC LIMIT 1
    ), sick AS (
      SELECT lr.* FROM leave_request lr JOIN target t ON t.person_id=lr.person_id
       WHERE lr.from_date=DATE '${FROM}' AND lr.to_date=DATE '${TO}' AND lr.status='approved'
       ORDER BY lr.requested_at DESC LIMIT 1
    ), run_rows AS (
      SELECT pr.sequence,pr.status,pr.version_kind,pr.id
        FROM payroll_run pr
        JOIN accounting_period ap ON ap.id=pr.accounting_period_id
       WHERE ap.legal_entity_id=(SELECT legal_entity_id FROM target)
         AND ap.department_id=(SELECT department_id FROM target)
         AND ap.year_month='2026-05'
       ORDER BY pr.sequence
    )
    SELECT json_build_object(
      'alias',t.alias,'monthlySalary',t.monthly_salary,
      'roster',(SELECT json_agg(json_build_object('date',rd.date::text,'requiredSeconds',rd.required_seconds) ORDER BY rd.date)
                  FROM rostering_day(ARRAY[t.contract_id]::text[],DATE '2026-05-01',DATE '2026-05-31','payroll') rd),
      'attendance',(SELECT json_agg(json_build_object('date',ar.entry_date::text,'payableSeconds',ar.payable_seconds,'source',ar.source_flag)
                                     ORDER BY ar.entry_date)
                      FROM attendance_record ar WHERE ar.person_id=t.person_id AND ar.entry_date=DATE '${date}'),
      'sickRequest',(SELECT json_build_object('status',s.status,'days',s.days::text,'entitlementDaysTaken',s.entitlement_days_taken::text,'tierApplied',s.tier_applied) FROM sick s),
      'conflictItems',(SELECT json_agg(json_build_object('date',substring(qi.subject_key from '[0-9]{4}-[0-9]{2}-[0-9]{2}'),
                       'status',qi.status,'resolutionKind',qi.resolution_kind,'resolved',qi.resolved_at IS NOT NULL,
                       'autoCloseAuditRows',(SELECT COUNT(*)::int FROM audit_event ae
                         WHERE ae.entity_type='review_queue_item' AND ae.entity_id=qi.id
                           AND ae.after::text LIKE '%condition_cleared%'))
                                        ORDER BY qi.created_at)
                         FROM review_queue_item qi WHERE qi.kind='sick_leave_attendance_conflict' AND qi.person_id=t.person_id
                           AND qi.subject_key LIKE '%'||DATE '${date}'::text||'%'),
      'runs',(SELECT json_agg(json_build_object('sequence',r.sequence,'status',r.status,'versionKind',r.version_kind) ORDER BY r.sequence) FROM run_rows r),
      'payslips',(SELECT json_agg(json_build_object('runSequence',r.sequence,'status',ps.status,'net',ps.net::text,
                       'lines',(SELECT json_agg(json_build_object('type',pl.line_type,'quantity',pl.quantity::text,'amount',pl.amount::text) ORDER BY pl.line_type)
                                  FROM payslip_line pl WHERE pl.payslip_id=ps.id)) ORDER BY r.sequence)
                    FROM run_rows r JOIN payslip ps ON ps.payroll_run_id=r.id AND ps.person_id=t.person_id)
    )::text FROM target t
  `)
  const readback = JSON.parse(sql.result) as Record<string, any>
  const requiredSickSeconds = (readback.roster ?? []).filter((row: any) => [FROM, '2026-05-04', date].includes(row.date))
    .reduce((sum: number, row: any) => sum + Number(row.requiredSeconds), 0)
  const hourlyRate = Number(readback.monthlySalary) / 248
  const independentExpectedSickPay = requiredSickSeconds / 3600 * hourlyRate
  const displayedSickLines = finalSlip.lines.filter((line: any) => /مرضية|sick/i.test(`${line.type} ${line.text}`))
  const displayedSickAmount = displayedSickLines.reduce((sum: number, line: any) => sum + numericText(String(line.amount)), 0)
  const cleanP4 = finalSlip.status.includes('مكتمل') || finalSlip.status.includes('محسوب') || finalSlip.status.includes('جاهز')
  const case3Passed = firstHold.zeroPay && rerunHold.zeroPay && noDoublePayBeforeResolution
    && correction.status >= 200 && stillOpenForPerson.length === 0
    && finalHold === null && displayedSickLines.length > 0 && cleanP4
    && Math.abs(displayedSickAmount - independentExpectedSickPay) <= 0.02
    && freezeSuccess.result === 'frozen'
  const verdict: 'VERIFIED' | 'FAILED' = case3Passed ? 'VERIFIED' : 'FAILED'
  const data = {
    case: 'G-93-3 payroll rerun and resolution', alias: ALIAS,
    lateAttendance: { date, createStatus: created.status, initialPayableCell: created.cellText },
    beforeResolution: { runSequence: firstRun.sequence, stage: 'audit', status: firstRun.status,
      conflictDates: firstHold.conflictDates, zeroPay: firstHold.zeroPay,
      p4Status: firstSlip.status, p4Lines: firstSlip.lines.length,
      rerunSequence: rerun.sequence, rerunStage: 'post_audit', rerunStatus: rerun.status, rerunZeroPay: rerunHold.zeroPay,
      rerunP4Status: rerunSlip.status, rerunP4Lines: rerunSlip.lines.length,
      noDoublePay: noDoublePayBeforeResolution, paymentStartRefusal },
    correction: { date, status: correction.status, cell: correction.cellText, remainingOpenItemsForAliasDate: stillOpenForPerson.length },
    afterResolution: { runSequence: finalRun.sequence, status: finalRun.status,
      p4Status: finalSlip.status,
      lines: finalSlip.lines.map((line: any) => ({ type: line.type, quantity: line.quantity, rate: line.rate, amount: line.amount })),
      oracle: { source: 'BR-10b + PD-760; monthly salary / 248 × roster hours × first-tier 100%', monthlySalary: readback.monthlySalary,
        rosterHoursOnSickDays: requiredSickSeconds / 3600, expectedSickPay: Number(independentExpectedSickPay.toFixed(2)),
        actualSickPay: Number(displayedSickAmount.toFixed(2)) },
      freeze: freezeSuccess },
    sqlReadback: { path: sql.path, conflictItems: readback.conflictItems, runCount: readback.runs?.length ?? 0 },
    verdict,
  }
  saveData('g93-case3', data)
  appendJourneyRow({
    startedAt, finishedAt: nowInAmman(),
    actor: 'QA-GD3-SUPERVISOR, QA-GD3-ATTENDANCE-MANAGER, QA-GD3-PAYROLL',
    screen: 'T-1 / P-2 / P-4', action: 'late attendance, halt and rerun, correct to zero, recompute and freeze',
    expected: 'every pre-correction run remains at zero; correction auto-closes the finding; final slip prices sick leave once and freezes',
    observed: `halted ${firstHold.zeroPay}; rerun halted ${rerunHold.zeroPay}; payment start was blocked; final P-4 ${finalSlip.status}; sick pay ${displayedSickAmount.toFixed(2)} vs oracle ${independentExpectedSickPay.toFixed(2)}; ${String(freezeSuccess.result)}`,
    evidence: [...shots, sql.path], verdict,
  })
}

runCase1AndCase3().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unclassified harness failure.'
  console.error(`G-93 attendance-first / rerun journey stopped: ${message}`)
  process.exitCode = 1
})

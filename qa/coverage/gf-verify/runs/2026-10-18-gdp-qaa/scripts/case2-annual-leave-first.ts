import { p5, t1, t7 } from '../../../../../../tools/e2e/actions/index.js'
import {
  appendJourneyRow, closeContext, config, launchBrowser, openActor, personFor, readSql, saveData, saveShot,
  scopeFor, startTrace, stopSanitizedTrace, timestamp, traceIdentifiers,
} from './gdpa-helpers.js'

const ALIAS = 'D13'
const FROM = '2026-05-03'
const TO = '2026-05-07'
const lateAttendanceDates = ['2026-05-03', '2026-05-04']
const LEAVE_TYPE = 'إجازة سنوية'
const hrLogin = process.env.GDP_HR_PROPOSER_LOGIN!
const hrPassword = process.env.GDP_LANE_ROLE_PASSWORD
const attendanceLogin = process.env.GDP_ATTENDANCE_LOGIN!
const payrollLogin = process.env.GDP_PAYROLL_LOGIN!
if (!hrLogin || !hrPassword || !attendanceLogin || !payrollLogin) throw new Error('HR, attendance, and payroll actors are required.')
const person = personFor(ALIAS)
const scope = scopeFor(ALIAS)
const started = timestamp()
const browser = await launchBrowser(config)
const hr = await openActor(browser, hrLogin, hrPassword)
const attendance = await openActor(browser, attendanceLogin)
const payroll = await openActor(browser, payrollLogin, hrPassword)
const traces = [
  { context: hr.context, filename: 'case2-annual-leave-first-hr.zip' },
  { context: attendance.context, filename: 'case2-annual-leave-first-attendance.zip' },
  { context: payroll.context, filename: 'case2-annual-leave-first-payroll.zip' },
]
const evidence: string[] = []
let report: Record<string, unknown> = { case: 2, alias: ALIAS, derived: true, leaveType: LEAVE_TYPE }
let verdict = 'BLOCKED'
let requestId = ''
try {
  for (const [index, trace] of traces.entries()) await startTrace(trace.context, `GDP case 2 annual leave first role ${index + 1}`)
  const requestBaseline = readSql('case2-clean-annual-days-before-request', `
    SELECT json_build_object('alias','${ALIAS}','dates',json_agg(json_build_object(
      'date',x::date::text,'rosterSeconds',rd.required_seconds,'attendanceRows',
      (SELECT count(*)::int FROM attendance_record ar WHERE ar.person_id=p.id AND ar.employment_contract_id=ec.id
        AND ar.entry_date=x::date AND ar.payable_seconds>0 AND NOT ar.voided_by_reattribution),
      'openLeaveRows',(SELECT count(*)::int FROM leave_request lr WHERE lr.person_id=p.id
        AND lr.status IN ('requested','approved') AND x::date BETWEEN lr.from_date AND lr.to_date)
    ) ORDER BY x))::text
    FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.id='${scope.contractId}'
    CROSS JOIN generate_series(DATE '${FROM}',DATE '${TO}',INTERVAL '1 day') x
    CROSS JOIN LATERAL rostering_day(ARRAY[ec.id]::text[],x::date,x::date,'payroll') rd
    WHERE p.id='${person.personId}'`)
  const clean = JSON.parse(requestBaseline.result.trim()) as { dates: Array<{ date: string; attendanceRows: number; openLeaveRows: number; rosterSeconds: number }> }
  const baseline = await p5.readSummary(hr.page, { person: person.jobNumber, asOf: '2026-10-18', leaveType: LEAVE_TYPE }, { config })
  evidence.push(await saveShot(hr.page, ALIAS, 'case2-annual-balance-before'))
  const existing = await p5.readRequests(hr.page, { person: person.jobNumber, asOf: '2026-10-18' }, { config })
  const exactRequest = existing.find(row => row.leaveType === LEAVE_TYPE
    && row.dateRange.includes('03/05/2026') && row.dateRange.includes('07/05/2026'))
  if (!exactRequest && existing.some(row => row.leaveType === LEAVE_TYPE
    && ['requested', 'approved'].includes(row.status) && row.dateRange.includes('03/05/2026'))) {
    throw new Error('D13 already has a different annual request overlapping the case 2 range.')
  }
  const created = exactRequest
    ? { status: 200, requestId: exactRequest.requestId, reusedExisting: true }
    : { ...(await p5.createRequest(hr.page, {
        person: person.jobNumber, leaveType: LEAVE_TYPE, from: FROM, to: TO,
      }, { config })), reusedExisting: false }
  requestId = created.requestId
  traceIdentifiers.push(requestId)
  const approval = exactRequest?.status === 'approved'
    ? { status: 200, requestId, alreadyApproved: true }
    : await p5.approveRequest(hr.page, { person: person.jobNumber, requestId, asOf: '2026-10-18', note: 'DERIVED GDP QA case 2 annual leave first' }, { config })
  const approvalAlreadyApproved = 'alreadyApproved' in approval && approval.alreadyApproved === true
  const approvedRows = await p5.readRequests(hr.page, { person: person.jobNumber, asOf: '2026-10-18' }, { config })
  const request = approvedRows.find(row => row.requestId === requestId)
  evidence.push(await saveShot(hr.page, ALIAS, 'case2-annual-approved'))

  const attendanceSetup: Array<Record<string, unknown>> = []
  for (const date of lateAttendanceDates) {
    const common = { alias: person.jobNumber, date, siteName: scope.siteName, departmentName: scope.departmentName, contractId: scope.contractId }
    const before = await t1.openPersonDay(attendance.page, common, { config })
    const cell = before.gridCell as Record<string, unknown>
    if (cell.locked === true) throw new Error(`T-1 fixture for ${ALIAS} ${date} was locked.`)
    const createdAttendance = before.recordId ? { status: 200, reusedExisting: true, cellText: before.cellText }
      : { ...(await t1.createManualEntry(attendance.page, {
          ...common, clockIn: '08:00', clockOut: '20:00', reasonCode: 'خطأ إدخال — تصحيح',
          note: `DERIVED GDP QA case 2 late attendance ${ALIAS} ${date}`,
        }, { config })), reusedExisting: false }
    const after = await t1.openPersonDay(attendance.page, common, { config })
    if (after.recordId) traceIdentifiers.push(after.recordId)
    attendanceSetup.push({ date, status: createdAttendance.status, reusedExisting: createdAttendance.reusedExisting,
      recordKept: Boolean(after.recordId), cellText: after.cellText, initiallyEmpty: !before.recordId,
      initiallyEditable: cell.locked === false })
  }
  evidence.push(await saveShot(attendance.page, ALIAS, 'case2-late-attendance-t1'))

  const rerun: Array<Record<string, unknown>> = []
  for (const date of lateAttendanceDates) {
    const common = { alias: person.jobNumber, date, siteName: scope.siteName, departmentName: scope.departmentName, contractId: scope.contractId }
    try {
      const updated = await t1.correctManualEntry(attendance.page, {
        ...common, clockIn: '08:00', clockOut: '20:00', reasonCode: 'خطأ إدخال — تصحيح',
        note: `DERIVED GDP QA case 2 idempotency rerun ${ALIAS} ${date}`,
      }, { config })
      rerun.push({ date, status: updated.status, cellText: updated.cellText, resultClass: 'PASS' })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      rerun.push({ date, resultClass: error instanceof Error && error.name === 'HarnessError' ? 'harness' : 'uncertain', error: message })
      break
    }
  }

  // T-7 is owned by the attendance-manager role in this fixture; payroll retains
  // ownership of P-2/P-11. The payroll actor has no T-7 screen grant.
  const queueFirst = await t7.listQueueByKind(attendance.page, { kind: 'sick_leave_attendance_conflict', siteId: scope.siteId }, { config })
  const firstItems = queueFirst.rows.filter(row => row.person_id === person.personId)
  firstItems.forEach(row => { if (row.id) traceIdentifiers.push(row.id) })
  const firstDates = firstItems.map(row => String((row.subject_ref as Record<string, unknown> | undefined)?.entry_date ?? row.date ?? ''))
    .filter(Boolean).sort()
  if (firstItems[0]?.id) await t7.openDeepLinkedItem(attendance.page, { id: firstItems[0].id }, { config })
  const guidance = await t7.readSickLeaveAttendanceConflict(attendance.page, {}, { config })
  evidence.push(await saveShot(attendance.page, ALIAS, 'case2-t7-annual-conflicts'))

  const queueAfterRerun = await t7.listQueueByKind(attendance.page, { kind: 'sick_leave_attendance_conflict', siteId: scope.siteId }, { config })
  const rerunItems = queueAfterRerun.rows.filter(row => row.person_id === person.personId)
  const rerunDates = rerunItems.map(row => String((row.subject_ref as Record<string, unknown> | undefined)?.entry_date ?? row.date ?? ''))
    .filter(Boolean).sort()
  const afterSql = readSql('case2-annual-late-attendance-and-conflicts', `
    SELECT json_build_object('alias','${ALIAS}',
      'attendance',COALESCE((SELECT json_agg(json_build_object('date',ar.entry_date::text,'payableSeconds',ar.payable_seconds,
        'source',ar.source_flag,'voided',ar.voided_by_reattribution) ORDER BY ar.entry_date)
        FROM attendance_record ar WHERE ar.person_id=p.id AND ar.employment_contract_id='${scope.contractId}'
          AND ar.entry_date=ANY(ARRAY[DATE '${lateAttendanceDates[0]}',DATE '${lateAttendanceDates[1]}'])
          AND NOT ar.voided_by_reattribution),'[]'::json),
      'attendanceRowCount',(SELECT count(*)::int FROM attendance_record ar WHERE ar.person_id=p.id
        AND ar.employment_contract_id='${scope.contractId}'
        AND ar.entry_date=ANY(ARRAY[DATE '${lateAttendanceDates[0]}',DATE '${lateAttendanceDates[1]}'])
        AND ar.payable_seconds>0 AND NOT ar.voided_by_reattribution),
      'attendanceDistinctDates',(SELECT count(DISTINCT ar.entry_date)::int FROM attendance_record ar WHERE ar.person_id=p.id
        AND ar.employment_contract_id='${scope.contractId}'
        AND ar.entry_date=ANY(ARRAY[DATE '${lateAttendanceDates[0]}',DATE '${lateAttendanceDates[1]}'])
        AND ar.payable_seconds>0 AND NOT ar.voided_by_reattribution),
      'conflicts',COALESCE((SELECT json_agg(json_build_object('date',qi.subject_ref->>'entry_date','status',qi.status,
        'resolutionKind',qi.resolution_kind,'resolved',qi.resolved_at IS NOT NULL) ORDER BY qi.subject_ref->>'entry_date')
        FROM review_queue_item qi WHERE qi.kind='sick_leave_attendance_conflict' AND qi.person_id=p.id
          AND qi.subject_ref->>'entry_date'=ANY(ARRAY['${lateAttendanceDates[0]}','${lateAttendanceDates[1]}'])),'[]'::json),
      'conflictRows', (SELECT count(*)::int FROM review_queue_item qi WHERE qi.kind='sick_leave_attendance_conflict'
        AND qi.person_id=p.id AND qi.subject_ref->>'entry_date'=ANY(ARRAY['${lateAttendanceDates[0]}','${lateAttendanceDates[1]}'])))::text
    FROM person p WHERE p.id='${person.personId}'`)
  const sql = JSON.parse(afterSql.result.trim()) as { attendance: unknown[]; attendanceRowCount: number; attendanceDistinctDates: number; conflicts: Array<{ date: string; status: string }>; conflictRows: number }
  const expectedDates = [...lateAttendanceDates].sort()
  const exactDates = JSON.stringify(firstDates) === JSON.stringify(expectedDates)
    && JSON.stringify(rerunDates) === JSON.stringify(expectedDates)
    && JSON.stringify(sql.conflicts.map(row => row.date).sort()) === JSON.stringify(expectedDates)
  const noDuplicates = firstItems.length === 2 && rerunItems.length === 2 && sql.conflictRows === 2
    && sql.attendanceRowCount === 2 && sql.attendanceDistinctDates === 2
  const attendanceKept = attendanceSetup.length === 2 && attendanceSetup.every(row => row.recordKept)
  const approved = approval.status >= 200 && approval.status < 300 && request?.status === 'approved'
  const guidanceOk = guidance.r8HoursReductionGuidance && guidance.leaveCorrectionGuidance
  verdict = approved && exactDates && noDuplicates && attendanceKept && guidanceOk ? 'VERIFIED' : 'FAILED'
  const requestBalances = await p5.readSummary(hr.page, { person: person.jobNumber, asOf: '2026-10-18', leaveType: LEAVE_TYPE }, { config })
  evidence.push(await saveShot(hr.page, ALIAS, 'case2-annual-after-conflict'))
  report = {
    case: 2, alias: ALIAS, derived: true, leaveType: LEAVE_TYPE,
    attendancePath: 'T-1 manual entry; the Golden imported-stage clone has no device-scoped badge mapping for this person.',
    request: { status: created.status, reusedExisting: created.reusedExisting, approvalStatus: approval.status,
      alreadyApproved: approvalAlreadyApproved, finalStatus: request?.status ?? 'missing',
      from: FROM, to: TO, tierApplied: approval.tierApplied, cappedAtBalance: approval.cappedAtBalance,
      balanceBefore: baseline.balances, balanceAfter: requestBalances.balances },
    cleanFixtureBeforeApproval: clean.dates,
    lateAttendance: attendanceSetup,
    'same-recordT1Rerun': rerun,
    t7FirstRead: { itemCount: firstItems.length, dates: firstDates },
    t7AfterRerun: { itemCount: rerunItems.length, dates: rerunDates },
    guidance: { r8: guidance.r8HoursReductionGuidance, correction: guidance.leaveCorrectionGuidance,
      manualResolveCount: guidance.resolveControlCount },
    sqlReadback: sql,
    expectedVsActual: [
      { behavior: 'clean annual dates before approval', expected: 'zero attendance / zero existing leave on May 3–7', actual: clean.dates },
      { behavior: 'approved annual leave precedes late attendance', expected: 'approved', actual: request?.status ?? 'missing' },
      { behavior: 'T-1 attendance remains on two workdays', expected: expectedDates, actual: attendanceSetup.map(row => row.date) },
      { behavior: 'one attendance row and conflict item per date after a same-record rerun', expected: '2 attendance rows / 2 conflict items', actual: `${sql.attendanceRowCount} attendance / ${sql.conflictRows} conflicts` },
      { behavior: 'T-7 exposes R8 and approved-leave correction guidance', expected: 'both', actual: `${guidance.r8HoursReductionGuidance} / ${guidance.leaveCorrectionGuidance}` },
    ],
    evidence,
  }
  saveData('case2-annual-leave-first', report)
  appendJourneyRow({ started, finished: timestamp(), actor: 'HR-1 + attendance manager + PAYROLL-1',
    screen: 'P-5 / T-1 / T-7', action: 'approve annual leave, add late T-1 attendance on two workdays, rerun same record, measure conflicts',
    expected: 'approved request first; attendance retained; exactly one open conflict per date with no duplicates; actionable T-7 guidance',
    observed: `P-5 ${request?.status}; T-1 kept ${attendanceSetup.length} rows; T-7 ${firstItems.length} then ${rerunItems.length} items on ${firstDates.join(', ')}.`,
    evidence: [...evidence, requestBaseline.path, afterSql.path], verdict })
} finally {
  for (const trace of traces) {
    const saved = await stopSanitizedTrace(trace.context, trace.filename)
    if (saved) evidence.push(saved)
  }
  await closeContext(hr.context)
  await closeContext(attendance.context)
  await closeContext(payroll.context)
  await browser.close()
}
process.stdout.write(`${JSON.stringify({ verdict, evidence, alias: ALIAS })}\n`)

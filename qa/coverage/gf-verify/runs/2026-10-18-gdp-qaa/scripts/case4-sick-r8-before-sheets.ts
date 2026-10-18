import { p5, t1, t7 } from '../../../../../../tools/e2e/actions/index.js'
import {
  appendJourneyRow, closeContext, config, launchBrowser, openActor, personFor, readSql, saveData, saveShot,
  scopeFor, startTrace, stopSanitizedTrace, timestamp, traceIdentifiers,
} from './gdpa-helpers.js'

const ALIAS = 'D06'
const DATE = '2026-05-03'
const LEAVE_TYPE = 'إجازة مرضية'
const hrLogin = process.env.GDP_HR_PROPOSER_LOGIN!
const hrPassword = process.env.GDP_LANE_ROLE_PASSWORD
const attendanceLogin = process.env.GDP_ATTENDANCE_LOGIN!
if (!hrLogin || !hrPassword || !attendanceLogin) throw new Error('HR-1 and attendance-manager actors are required.')
const person = personFor(ALIAS)
const scope = scopeFor(ALIAS)
const started = timestamp()
const browser = await launchBrowser(config)
const hr = await openActor(browser, hrLogin, hrPassword)
const attendance = await openActor(browser, attendanceLogin)
const traces = [
  { context: hr.context, filename: 'case4-sick-r8-hr.zip' },
  { context: attendance.context, filename: 'case4-sick-r8-attendance-t7.zip' },
]
const evidence: string[] = []
let verdict = 'BLOCKED'
let report: Record<string, unknown> = { case: 4, alias: ALIAS, derived: true, leaveType: LEAVE_TYPE, date: DATE }
try {
  for (const [index, trace] of traces.entries()) await startTrace(trace.context, `GDP case 4 sick R8 role ${index + 1}`)
  const beforeSql = readSql('case4-sick-clean-date-before-request', `
    SELECT json_build_object('alias','${ALIAS}','date','${DATE}',
      'rosterSeconds',rd.required_seconds,
      'positiveAttendanceRows',(SELECT count(*)::int FROM attendance_record ar
        WHERE ar.person_id=p.id AND ar.employment_contract_id=ec.id AND ar.entry_date=DATE '${DATE}'
          AND ar.payable_seconds>0 AND NOT ar.voided_by_reattribution),
      'activeLeaveRows',(SELECT count(*)::int FROM leave_request lr WHERE lr.person_id=p.id
        AND lr.status IN ('requested','approved') AND DATE '${DATE}' BETWEEN lr.from_date AND lr.to_date))::text
    FROM person p JOIN employment_contract ec ON ec.id='${scope.contractId}' AND ec.person_id=p.id
    CROSS JOIN LATERAL rostering_day(ARRAY[ec.id]::text[],DATE '${DATE}',DATE '${DATE}','payroll') rd
    WHERE p.id='${person.personId}'`)
  const clean = JSON.parse(beforeSql.result.trim()) as { positiveAttendanceRows: number; activeLeaveRows: number; rosterSeconds: number }
  if (clean.positiveAttendanceRows || clean.activeLeaveRows || clean.rosterSeconds <= 0) {
    throw new Error(`D06 sick workday is not clean/rostered: ${JSON.stringify(clean)}`)
  }
  const baseline = await p5.readSummary(hr.page, { person: person.jobNumber, asOf: '2026-10-18', leaveType: LEAVE_TYPE }, { config })
  evidence.push(await saveShot(hr.page, ALIAS, 'case4-sick-balance-before'))
  const prior = await p5.readRequests(hr.page, { person: person.jobNumber, asOf: '2026-10-18' }, { config })
  let request = prior.find(row => row.leaveType === LEAVE_TYPE && row.dateRange.includes('03/05/2026')
    && ['requested', 'approved'].includes(row.status))
  let createResult: Record<string, unknown> = { reusedExisting: Boolean(request) }
  if (!request) {
    const created = await p5.createRequest(hr.page, { person: person.jobNumber, leaveType: LEAVE_TYPE, from: DATE, to: DATE }, { config })
    traceIdentifiers.push(created.requestId)
    createResult = { status: created.status, reusedExisting: false }
    const approved = await p5.approveRequest(hr.page, { person: person.jobNumber, requestId: created.requestId,
      asOf: '2026-10-18', note: 'DERIVED GDP QA case 4 sick leave first' }, { config })
    createResult = { ...createResult, approvalStatus: approved.status }
    request = (await p5.readRequests(hr.page, { person: person.jobNumber, asOf: '2026-10-18' }, { config }))
      .find(row => row.requestId === created.requestId)
  } else if (request.status === 'requested') {
    const approved = await p5.approveRequest(hr.page, { person: person.jobNumber, requestId: request.requestId,
      asOf: '2026-10-18', note: 'DERIVED GDP QA case 4 sick leave first' }, { config })
    createResult = { reusedExisting: true, approvalStatus: approved.status }
    request = (await p5.readRequests(hr.page, { person: person.jobNumber, asOf: '2026-10-18' }, { config }))
      .find(row => row.requestId === request!.requestId)
  }
  if (!request || request.status !== 'approved') throw new Error(`Sick request did not reach approved state: ${JSON.stringify(request)}`)
  traceIdentifiers.push(request.requestId)
  evidence.push(await saveShot(hr.page, ALIAS, 'case4-sick-approved'))

  const common = { alias: person.jobNumber, date: DATE, siteName: scope.siteName, departmentName: scope.departmentName, contractId: scope.contractId }
  const t1Before = await t1.openPersonDay(attendance.page, common, { config })
  if (t1Before.recordId || (t1Before.gridCell as Record<string, unknown>).locked === true) {
    throw new Error(`D06 T-1 cell was not empty/editable before late attendance: ${JSON.stringify({ hasRecord: Boolean(t1Before.recordId), cellText: t1Before.cellText })}`)
  }
  const late = await t1.createManualEntry(attendance.page, { ...common, clockIn: '08:00', clockOut: '16:00',
    reasonCode: 'خطأ إدخال — تصحيح', note: `DERIVED GDP QA case 4 late attendance ${ALIAS} ${DATE}` }, { config })
  const afterLate = await t1.openPersonDay(attendance.page, common, { config })
  if (afterLate.recordId) traceIdentifiers.push(afterLate.recordId)
  evidence.push(await saveShot(attendance.page, ALIAS, 'case4-sick-late-attendance'))
  const firstQueue = await t7.listQueueByKind(attendance.page, { kind: 'sick_leave_attendance_conflict', siteId: scope.siteId }, { config })
  const selectedItems = firstQueue.rows.filter(row => row.person_id === person.personId
    && String((row.subject_ref as Record<string, unknown> | undefined)?.entry_date ?? '') === DATE)
  if (selectedItems[0]?.id) {
    traceIdentifiers.push(selectedItems[0].id)
    await t7.openDeepLinkedItem(attendance.page, { id: selectedItems[0].id }, { config })
  }
  const guidance = await t7.readSickLeaveAttendanceConflict(attendance.page, {}, { config })
  evidence.push(await saveShot(attendance.page, ALIAS, 'case4-sick-conflict-open'))
  const openSql = readSql('case4-sick-conflict-before-r8', `
    SELECT json_build_object('alias','${ALIAS}','date','${DATE}',
      'attendanceRows',(SELECT count(*)::int FROM attendance_record ar WHERE ar.person_id=p.id
        AND ar.employment_contract_id='${scope.contractId}' AND ar.entry_date=DATE '${DATE}'
        AND ar.payable_seconds>0 AND NOT ar.voided_by_reattribution),
      'conflicts',COALESCE((SELECT json_agg(json_build_object('status',qi.status,'resolved',qi.resolved_at IS NOT NULL))
        FROM review_queue_item qi WHERE qi.kind='sick_leave_attendance_conflict' AND qi.person_id=p.id
          AND qi.subject_ref->>'entry_date'='${DATE}'),'[]'::json))::text
    FROM person p WHERE p.id='${person.personId}'`)
  const openState = JSON.parse(openSql.result.trim()) as { attendanceRows: number; conflicts: Array<{ status: string }> }

  const r8 = await t1.adjustHours(attendance.page, { ...common, hours: '0', kind: 'approved_reduction',
    reasonText: 'تصحيح إداري', note: `DERIVED GDP QA case 4 R8 approved reduction ${ALIAS} ${DATE}` }, { config })
  evidence.push(await saveShot(attendance.page, ALIAS, 'case4-sick-r8-zero-hours'))
  const afterSql = readSql('case4-sick-r8-and-auto-close-readback', `
    SELECT json_build_object('alias','${ALIAS}','date','${DATE}',
      'attendance',COALESCE((SELECT json_agg(json_build_object('deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,
        'source',ar.source_flag,'voided',ar.voided_by_reattribution) ORDER BY ar.version DESC)
        FROM attendance_record ar WHERE ar.person_id=p.id AND ar.employment_contract_id='${scope.contractId}'
          AND ar.entry_date=DATE '${DATE}' AND NOT ar.voided_by_reattribution),'[]'::json),
      'adjustments',COALESCE((SELECT json_agg(json_build_object('kind',aa.kind,'fromSeconds',aa.from_seconds,'toSeconds',aa.to_seconds,
      'reason',rc.name_ar,'hasNote',length(aa.note)>0) ORDER BY aa.at)
        FROM attendance_record ar JOIN attendance_adjustment aa ON aa.attendance_record_id=ar.id
        LEFT JOIN reason_code rc ON rc.id=aa.reason_code_id
        WHERE ar.person_id=p.id AND ar.employment_contract_id='${scope.contractId}' AND ar.entry_date=DATE '${DATE}'),'[]'::json),
      'conflicts',COALESCE((SELECT json_agg(json_build_object('status',qi.status,'resolutionKind',qi.resolution_kind,
        'resolved',qi.resolved_at IS NOT NULL,'resolvedBySystem',qi.resolved_by IS NULL) ORDER BY qi.id)
        FROM review_queue_item qi WHERE qi.kind='sick_leave_attendance_conflict' AND qi.person_id=p.id
          AND qi.subject_ref->>'entry_date'='${DATE}'),'[]'::json))::text
    FROM person p WHERE p.id='${person.personId}'`)
  const after = JSON.parse(afterSql.result.trim()) as { attendance: Array<{ deviceSeconds: number; payableSeconds: number }>; adjustments: Array<Record<string, unknown>>; conflicts: Array<{ status: string; resolutionKind: string; resolved: boolean; resolvedBySystem: boolean }> }
  const finalSummary = await p5.readSummary(hr.page, { person: person.jobNumber, asOf: '2026-10-18', leaveType: LEAVE_TYPE }, { config })
  const autoClosed = after.conflicts.length === 1 && after.conflicts[0]?.status === 'resolved'
    && after.conflicts[0]?.resolutionKind === 'condition_cleared' && after.conflicts[0]?.resolvedBySystem
  const heldExactlyOne = openState.attendanceRows === 1 && openState.conflicts.length === 1 && openState.conflicts[0]?.status === 'open'
  const r8Pass = r8.status >= 200 && r8.status < 300 && after.attendance.some(row => row.deviceSeconds > 0 && row.payableSeconds === 0)
    && after.adjustments.some(row => row.kind === 'approved_reduction' && Number(row.toSeconds) === 0 && row.reason === 'تصحيح إداري')
  verdict = clean.positiveAttendanceRows === 0 && request.status === 'approved' && selectedItems.length === 1
    && guidance.r8HoursReductionGuidance && heldExactlyOne && r8Pass && autoClosed ? 'VERIFIED' : 'FAILED'
  report = {
    case: 4, alias: ALIAS, derived: true, leaveType: LEAVE_TYPE, date: DATE,
    route: 'T-1 manual entry followed by R8 approved_reduction before daily sheets were prepared; no T-5 badge mapping for this alias.',
    cleanFixture: { ...clean, sqlEvidence: beforeSql.path }, sickRequest: { status: request.status, requestId: request.requestId,
      balanceBefore: baseline.balances, balanceAfter: finalSummary.balances, createApproval: createResult },
    attendanceFirstOutcome: { status: late.status, recordKept: Boolean(afterLate.recordId), cellText: afterLate.cellText },
    t7BeforeR8: { count: selectedItems.length, date: DATE, guidanceR8: guidance.r8HoursReductionGuidance,
      guidanceCorrection: guidance.leaveCorrectionGuidance, sql: openState, sqlEvidence: openSql.path },
    r8: { status: r8.status, cellText: r8.cellText, deviceEvidenceReadOnly: r8.deviceEvidenceReadOnly,
      independentExpected: { deviceHours: Number(clean.rosterSeconds) / 3600, payableHoursAfterApprovedReduction: 0 } },
    afterR8: { ...after, autoClosed, sqlEvidence: afterSql.path },
    stage: 'resolved before stage-2 sheet preparation and approval; signed-sheet edit policy therefore not needed.',
    expectedVsActual: [
      { behavior: 'approved sick before late attendance on a clean roster workday', expected: 'approved then one conflict', actual: `${request.status} then ${selectedItems.length} T-7 items` },
      { behavior: 'R8 reduction records zero payable hours while retaining real clock evidence', expected: `${Number(clean.rosterSeconds) / 3600} device hours / 0 payable`, actual: after.attendance },
      { behavior: 'queue auto-closes only after live condition clears', expected: 'one condition_cleared system resolution', actual: after.conflicts },
    ],
    evidence,
  }
  saveData('case4-sick-r8-before-sheets', report)
  appendJourneyRow({ started, finished: timestamp(), actor: 'HR-1 + attendance manager', screen: 'P-5 / T-1 / T-7',
    action: 'approve DERIVED sick leave, add late attendance, record conflict, apply R8 approved reduction before sheet approval',
    expected: 'one conflict while payable attendance is positive; R8 sets payable to zero; T-7 auto-closes with audit',
    observed: `${selectedItems.length} conflict item; R8 HTTP ${r8.status}; payable zero; auto-closed=${autoClosed}.`, evidence: [...evidence, beforeSql.path, openSql.path, afterSql.path], verdict })
} finally {
  for (const trace of traces) {
    const saved = await stopSanitizedTrace(trace.context, trace.filename)
    if (saved) evidence.push(saved)
  }
  await closeContext(hr.context)
  await closeContext(attendance.context)
  await browser.close()
}
process.stdout.write(`${JSON.stringify({ verdict, evidence, alias: ALIAS })}\n`)

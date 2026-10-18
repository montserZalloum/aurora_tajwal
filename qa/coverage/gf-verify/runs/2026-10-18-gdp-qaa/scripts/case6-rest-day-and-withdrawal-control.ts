import { readFileSync } from 'node:fs'
import { p5, t1, t7 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { openActor, personFor, readSql, saveData, saveShot, scopeFor, startTrace, stopSanitizedTrace, traceIdentifiers } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp_after_controls') {
  throw new HarnessError('CONFIGURATION', 'Case 6 must run on the disposable after-setup control clone.')
}
const alias = 'D13'
const person = personFor(alias)
const scope = scopeFor(alias)
const from = '2026-05-07'
const to = '2026-05-09'
const dates = ['2026-05-07', '2026-05-08']
const leaveType = 'إجازة سنوية'
const hrPassword = readFileSync('/tmp/gdpa-role-password-qa-lane-a', 'utf8').trim()
const baselineRaw = readSql('case6-rest-and-workday-clean-fixture', `
  SELECT json_build_object('alias','${alias}','days',json_agg(json_build_object('date',x::date::text,
      'rosterSeconds',rd.required_seconds,
    'positiveAttendanceRows',(SELECT count(*)::int FROM attendance_record ar WHERE ar.person_id=p.id
      AND ar.employment_contract_id=ec.id AND ar.entry_date=x::date AND ar.payable_seconds>0 AND NOT ar.voided_by_reattribution),
    'openLeaveRows',(SELECT count(*)::int FROM leave_request lr WHERE lr.person_id=p.id
      AND lr.status IN ('requested','approved') AND x::date BETWEEN lr.from_date AND lr.to_date)) ORDER BY x))::text
    FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.id='${scope.contractId}'
    CROSS JOIN generate_series(DATE '${from}',DATE '${to}',INTERVAL '1 day') x
    CROSS JOIN LATERAL rostering_day(ARRAY[ec.id]::text[],x::date,x::date,'payroll') rd
    WHERE p.id='${person.personId}'`)
const baseline = JSON.parse(baselineRaw.result.trim()) as { days: Array<{ date: string; rosterSeconds: number; positiveAttendanceRows: number; openLeaveRows: number }> }
if (baseline.days.length !== 3 || baseline.days.some(day => day.positiveAttendanceRows || day.openLeaveRows)
  || baseline.days.find(day => day.date === '2026-05-08')?.rosterSeconds !== 0
  || baseline.days.find(day => day.date === '2026-05-07')?.rosterSeconds <= 0
  || baseline.days.find(day => day.date === '2026-05-09')?.rosterSeconds <= 0) {
  throw new HarnessError('DATABASE_GUARD', 'D13 May 7–9 is not the expected clean workday/rest-day/workday control range.')
}

const browser = await launchBrowser(config)
const hr = await openActor(browser, 'QA-GDPA-HR1', hrPassword)
const attendance = await openActor(browser, 'U-140')
let hrTrace: string | null = null
let attendanceTrace: string | null = null
const screenshots: string[] = []
let request: Record<string, any> = {}
let approval: Record<string, any> = {}
let entries: Array<Record<string, any>> = []
let t7Before: Record<string, any> = {}
let proposal: Record<string, any> = {}
let withdrawal: Record<string, any> = {}
let history: Record<string, any> = {}
let after: Record<string, any> = {}
try {
  await startTrace(hr.context, 'GDP QA A disposable control: annual range with rest-day attendance and correction withdrawal')
  await startTrace(attendance.context, 'GDP QA A disposable control: workday and rest-day T-1 attendance')
  const existing = await p5.readRequests(hr.page, { person: person.jobNumber, asOf: '2026-10-18' }, { config })
  const overlap = existing.find(row => row.leaveType === leaveType && ['requested', 'approved'].includes(row.status)
    && (row.dateRange.includes('07/05/2026') || row.dateRange.includes('09/05/2026')))
  if (overlap) throw new HarnessError('DATABASE_GUARD', 'The control clone already has a conflicting annual request for D13 May 7–9.')
  const beforeBalance = await p5.readSummary(hr.page, { person: person.jobNumber, asOf: '2026-10-18', leaveType }, { config })
  screenshots.push(await saveShot(hr.page, alias, 'case6-annual-balance-before'))
  request = await p5.createRequest(hr.page, { person: person.jobNumber, leaveType, from, to }, { config }) as unknown as Record<string, any>
  traceIdentifiers.push(String(request.requestId ?? ''))
  approval = await p5.approveRequest(hr.page, { person: person.jobNumber, requestId: String(request.requestId),
    asOf: '2026-10-18', note: 'DERIVED G-93 control: May 7–9 includes two workdays and one rest day.' }, { config }) as unknown as Record<string, any>
  screenshots.push(await saveShot(hr.page, alias, 'case6-annual-range-approved'))
  const approvedRows = await p5.readRequests(hr.page, { person: person.jobNumber, asOf: '2026-10-18' }, { config })
  const approvedRow = approvedRows.find(row => row.requestId === request.requestId)
  if (approval.status < 200 || approval.status >= 300 || approvedRow?.status !== 'approved') {
    throw new HarnessError('AUTOMATION', 'The clean DERIVED annual control request was not approved.')
  }

  for (const date of dates) {
    const common = { alias: person.jobNumber, date, siteName: scope.siteName, departmentName: scope.departmentName, contractId: scope.contractId }
    const before = await t1.openPersonDay(attendance.page, common, { config })
    if (before.gridCell.locked !== false || before.recordId) throw new HarnessError('DATABASE_GUARD', `T-1 control day ${date} is not empty and editable.`)
    const result = await t1.createManualEntry(attendance.page, { ...common, clockIn: '08:00', clockOut: '20:00',
      reasonCode: 'خطأ إدخال — تصحيح', note: `DERIVED GDP QA case 6 control attendance ${alias} ${date}` }, { config })
    const afterDay = await t1.openPersonDay(attendance.page, common, { config })
    if (afterDay.recordId) traceIdentifiers.push(afterDay.recordId)
    entries.push({ date, status: result.status, recordKept: Boolean(afterDay.recordId), cellText: afterDay.cellText,
      rosterSeconds: before.gridCell.rosterSeconds ?? null })
  }
  screenshots.push(await saveShot(attendance.page, alias, 'case6-workday-and-rest-day-attendance'))

  const queue = await t7.listQueueByKind(attendance.page, { kind: 'sick_leave_attendance_conflict', siteId: scope.siteId }, { config })
  const items = queue.rows.filter(row => row.person_id === person.personId && dates.includes(String(row.date ?? row.subject_ref?.entry_date ?? '')))
  items.forEach(row => { if (row.id) traceIdentifiers.push(row.id) })
  const itemDates = items.map(row => String(row.subject_ref?.entry_date ?? row.date ?? '')).filter(Boolean).sort()
  t7Before = { count: items.length, dates: itemDates }
  screenshots.push(await saveShot(attendance.page, alias, 'case6-t7-workday-only-conflict'))

  proposal = await p5.proposeLeaveCorrection(hr.page, { person: person.jobNumber, requestId: String(request.requestId), kind: 'replace',
    ranges: [{ from: '2026-05-09', to: '2026-05-09' }], reason: 'عمل الموظف خلال الإجازة',
    note: 'DERIVED G-93 control: withdraw this proposer-owned pending correction after preview.', asOf: '2026-10-18' },
    { config, evidence: 'none' }) as unknown as Record<string, any>
  traceIdentifiers.push(String(proposal.correctionId ?? ''))
  screenshots.push(await saveShot(hr.page, alias, 'case6-pending-correction-preview'))
  withdrawal = await p5.withdrawLeaveCorrection(hr.page, { person: person.jobNumber, correctionId: String(proposal.correctionId) },
    { config, evidence: 'none' }) as unknown as Record<string, any>
  history = await p5.readLeaveHistory(hr.page, { person: person.jobNumber, asOf: '2026-10-18' }, { config }) as unknown as Record<string, any>
  screenshots.push(await saveShot(hr.page, alias, 'case6-own-correction-withdrawn'))
  const finalSql = readSql('case6-rest-day-and-correction-withdrawal-readback', `
    SELECT json_build_object('alias','${alias}',
      'attendance',COALESCE((SELECT json_agg(json_build_object('date',ar.entry_date::text,'deviceSeconds',ar.device_seconds,
        'payableSeconds',ar.payable_seconds,'voided',ar.voided_by_reattribution) ORDER BY ar.entry_date)
        FROM attendance_record ar WHERE ar.person_id=p.id AND ar.employment_contract_id='${scope.contractId}'
          AND ar.entry_date=ANY(ARRAY[DATE '2026-05-07',DATE '2026-05-08']) AND NOT ar.voided_by_reattribution),'[]'::json),
      'conflicts',COALESCE((SELECT json_agg(json_build_object('date',qi.subject_ref->>'entry_date','kind',qi.kind,'status',qi.status)
        ORDER BY qi.subject_ref->>'entry_date') FROM review_queue_item qi WHERE qi.person_id=p.id
          AND qi.subject_ref->>'entry_date'=ANY(ARRAY['2026-05-07','2026-05-08']) AND qi.kind='sick_leave_attendance_conflict'),'[]'::json),
      'conflictRows',(SELECT count(*)::int FROM review_queue_item qi WHERE qi.person_id=p.id
        AND qi.subject_ref->>'entry_date'=ANY(ARRAY['2026-05-07','2026-05-08']) AND qi.kind='sick_leave_attendance_conflict'),
      'correction', (SELECT json_build_object('status',lc.status,'kind',lc.kind) FROM leave_correction lc
        WHERE lc.original_leave_request_id='${String(request.requestId).replaceAll("'", "''")}' ORDER BY lc.proposed_at DESC LIMIT 1),
      'openCorrections',(SELECT count(*)::int FROM leave_correction lc WHERE lc.original_leave_request_id='${String(request.requestId).replaceAll("'", "''")}' AND lc.status='proposed'),
      'originalRequestStatus',(SELECT lr.status FROM leave_request lr WHERE lr.id='${String(request.requestId).replaceAll("'", "''")}'))::text
    FROM person p WHERE p.id='${person.personId}'`)
  after = JSON.parse(finalSql.result.trim()) as Record<string, any>
  after.sqlEvidence = finalSql.path
  const attendanceRows = after.attendance as Array<Record<string, any>>
  const conflictRows = after.conflicts as Array<Record<string, any>>
  const correctDates = JSON.stringify(itemDates) === JSON.stringify(['2026-05-07'])
    && Number(after.conflictRows) === 1 && conflictRows.length === 1 && conflictRows[0].date === '2026-05-07'
  const restAttendanceKept = entries.length === 2 && attendanceRows.some(row => row.date === '2026-05-08' && Number(row.deviceSeconds) === 43200)
  const workedDateConflict = attendanceRows.some(row => row.date === '2026-05-07' && Number(row.payableSeconds) === 43200)
  const previewDates = (proposal.attendedDates as string[] | undefined) ?? []
  const nonWorkingDates = (proposal.nonWorkingDates as string[] | undefined) ?? []
  const correctionWithdrawn = withdrawal.status >= 200 && withdrawal.decision === 'withdrawn'
    && after.correction?.status === 'withdrawn' && Number(after.openCorrections) === 0 && after.originalRequestStatus === 'approved'
  const pass = correctDates && restAttendanceKept && workedDateConflict && JSON.stringify(previewDates) === JSON.stringify(['2026-05-07'])
    && JSON.stringify(nonWorkingDates) === JSON.stringify(['2026-05-08']) && correctionWithdrawn
    const report = { case: 6, alias, derived: true, controlDatabase: config.expectedDb,
    annualRange: { from, to, workdayRestWorkday: baseline.days.map(({ date, rosterSeconds }) => ({ date, rosterSeconds })),
      approvedStatus: approvedRow?.status ?? 'missing', requestStatus: approval.status, balanceBefore: beforeBalance.balances },
    lateAttendance: entries, t7: t7Before, correctionPreview: { attendedDates: previewDates, nonWorkingDates },
    withdrawal: { httpStatus: withdrawal.status, decision: withdrawal.decision, finalStatus: after.correction?.status,
      originalRequestStatus: after.originalRequestStatus, openCorrections: after.openCorrections },
    final: after, screenshots, traces: { hr: 'traces/case6-hr-correction-withdrawal.zip', attendance: 'traces/case6-attendance-rest-day.zip' },
    sqlEvidence: [baselineRaw.path, String(after.sqlEvidence)], verdict: pass ? 'PASS' : 'FAIL', classification: pass ? null : 'product' }
  saveData('case6-rest-day-and-withdrawal-control', report)
  process.stdout.write(`${JSON.stringify({ verdict: report.verdict, t7: report.t7, correctionPreview: report.correctionPreview,
    withdrawal: report.withdrawal, final: report.final })}\n`)
  if (!pass) throw new HarnessError('DATABASE', 'Rest-day conflict or proposer-owned correction withdrawal control did not match the expected behavior.')
} finally {
  hrTrace = await stopSanitizedTrace(hr.context, 'case6-hr-correction-withdrawal.zip')
  attendanceTrace = await stopSanitizedTrace(attendance.context, 'case6-attendance-rest-day.zip')
  await closeContext(hr.context)
  await closeContext(attendance.context)
  await browser.close()
}

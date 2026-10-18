import path from 'node:path'
import { p5, t1 } from '../../../../../../tools/e2e/actions/index.js'
import {
  appendJourneyRow, closeContext, config, launchBrowser, openActor, personFor, readSql, saveData, saveShot,
  scopeFor, startTrace, stopSanitizedTrace, timestamp, traceIdentifiers,
} from './gdpa-helpers.js'

const ALIAS = 'D01'
const FROM = '2026-05-07'
const TO = '2026-05-09'
const attendanceDates = ['2026-05-07', '2026-05-09']
const actor = process.env.GDP_HR_PROPOSER_LOGIN!
const hrPassword = process.env.GDP_LANE_ROLE_PASSWORD
const attendanceActor = process.env.GDP_ATTENDANCE_LOGIN!
if (!actor || !attendanceActor || !hrPassword) throw new Error('Lane HR-1, attendance manager, and role password are required.')
const person = personFor(ALIAS)
const scope = scopeFor(ALIAS)
const started = timestamp()
const browser = await launchBrowser(config)
const hr = await openActor(browser, actor, hrPassword)
const attendance = await openActor(browser, attendanceActor)
const traces: Array<{ context: typeof hr.context; filename: string }> = []
let verdict = 'BLOCKED'
const evidence: string[] = []
let report: Record<string, unknown> = { case: 1, alias: ALIAS, importedFixture: 'contract-scoped positive imported attendance on two workdays with a roster rest day inside the request range' }
try {
  await startTrace(attendance.context, 'GDP case 1 attendance first setup')
  await startTrace(hr.context, 'GDP case 1 annual leave approval refusal')
  traces.push({ context: attendance.context, filename: 'case1-attendance-first-manager.zip' }, { context: hr.context, filename: 'case1-attendance-first-hr.zip' })

  const baseline = await p5.readSummary(hr.page, { person: person.jobNumber, asOf: '2026-05-31', leaveType: 'إجازة سنوية' }, { config })
  const balanceBeforeSql = readSql('case1-annual-balance-before', `
    SELECT json_build_object('alias','${ALIAS}',
      'balances',COALESCE((SELECT json_agg(json_build_object('opening',lb.opening_days::text,'accrued',lb.accrued::text,
        'taken',lb.taken::text,'adjusted',lb.adjusted::text,'available',(lb.opening_days+lb.accrued-lb.taken+lb.adjusted)::text)
        ORDER BY lb.as_of DESC) FROM leave_balance lb JOIN leave_type lt ON lt.id=lb.leave_type_id
        WHERE lb.person_id=p.id AND lt.kind='annual' AND lb.as_of<=DATE '2026-05-31'),'[]'::json),
      'available',COALESCE((SELECT SUM(lb.opening_days+lb.accrued-lb.taken+lb.adjusted)
        FROM leave_balance lb JOIN leave_type lt ON lt.id=lb.leave_type_id
        WHERE lb.person_id=p.id AND lt.kind='annual' AND lb.as_of<=DATE '2026-05-31'),0)::text)
      FROM person p WHERE p.id='${person.personId}'`)

  const pre = readSql('case1-attendance-first-fixture', `
    SELECT json_build_object('alias','${ALIAS}','rows',COALESCE(json_agg(json_build_object('date',ar.entry_date::text,
      'seconds',ar.payable_seconds) ORDER BY ar.entry_date),'[]'::json))
      FROM person p JOIN attendance_record ar ON ar.person_id=p.id JOIN employment_contract ec
        ON ec.id=ar.employment_contract_id AND ec.person_id=p.id AND ec.status='active'
     WHERE p.id='${person.personId}' AND ar.employment_contract_id='${scope.contractId}'
       AND ar.entry_date BETWEEN DATE '${FROM}' AND DATE '${TO}'
       AND ar.payable_seconds>0 AND NOT ar.voided_by_reattribution AND ar.source_flag='آلي'`)
  const liveImported = JSON.parse(pre.result.trim()) as { rows: Array<{ date: string; seconds: number }> }
  const setup: Array<{ date: string; status: number; cellText: string }> = []
  for (const date of attendanceDates) {
    const common = { alias: person.jobNumber, date, siteName: scope.siteName, departmentName: scope.departmentName }
    const existing = await t1.openPersonDay(attendance.page, common, { config })
    if (existing.recordId) setup.push({ date, status: 200, cellText: existing.cellText })
    else {
      const result = await t1.createManualEntry(attendance.page, {
        ...common, clockIn: '08:00', clockOut: '16:00', reasonCode: 'خطأ إدخال — تصحيح',
        note: `DERIVED GDP QA case 1 attendance-first setup ${ALIAS} ${date}`,
      }, { config })
      setup.push({ date, status: result.status, cellText: result.cellText })
    }
  }
  evidence.push(await saveShot(attendance.page, ALIAS, 'case1-attendance-setup'))

  const priorRows = await p5.readRequests(hr.page, { person: person.jobNumber, asOf: '2026-05-31' }, { config })
  const priorRequest = priorRows.find(row => row.leaveType === 'إجازة سنوية' && row.status === 'requested'
    && row.dateRange.includes('03/05/2026') && row.dateRange.includes('06/05/2026'))
  const created = priorRequest ? { status: 200, requestId: priorRequest.requestId }
    : await p5.createRequest(hr.page, { person: person.jobNumber, leaveType: 'إجازة سنوية', from: FROM, to: TO }, { config })
  const decision = await p5.approveRequest(hr.page, {
    person: person.jobNumber, requestId: created.requestId, asOf: '2026-05-31', expectSickAttendanceConflict: true,
  }, { config })
  const refusal = await p5.readSickAttendanceRefusal(hr.page, {}, { config })
  evidence.push(await saveShot(hr.page, ALIAS, 'case1-annual-refusal'))
  const rows = await p5.readRequests(hr.page, { person: person.jobNumber, asOf: '2026-05-31' }, { config })
  const request = rows.find(row => row.requestId === created.requestId)
  const after = await p5.readSummary(hr.page, { person: person.jobNumber, asOf: '2026-05-31', leaveType: 'إجازة سنوية' }, { config })
  const balanceAfterSql = readSql('case1-annual-balance-after-refusal', `
    SELECT json_build_object('alias','${ALIAS}',
      'balances',COALESCE((SELECT json_agg(json_build_object('opening',lb.opening_days::text,'accrued',lb.accrued::text,
        'taken',lb.taken::text,'adjusted',lb.adjusted::text,'available',(lb.opening_days+lb.accrued-lb.taken+lb.adjusted)::text)
        ORDER BY lb.as_of DESC) FROM leave_balance lb JOIN leave_type lt ON lt.id=lb.leave_type_id
        WHERE lb.person_id=p.id AND lt.kind='annual' AND lb.as_of<=DATE '2026-05-31'),'[]'::json),
      'available',COALESCE((SELECT SUM(lb.opening_days+lb.accrued-lb.taken+lb.adjusted)
        FROM leave_balance lb JOIN leave_type lt ON lt.id=lb.leave_type_id
        WHERE lb.person_id=p.id AND lt.kind='annual' AND lb.as_of<=DATE '2026-05-31'),0)::text,
      'requestStatus',(SELECT lr.status FROM leave_request lr WHERE lr.person_id=p.id AND lr.id='${created.requestId}'),
      'requestFrom',(SELECT lr.from_date::text FROM leave_request lr WHERE lr.person_id=p.id AND lr.id='${created.requestId}'),
      'requestTo',(SELECT lr.to_date::text FROM leave_request lr WHERE lr.person_id=p.id AND lr.id='${created.requestId}'))
      FROM person p WHERE p.id='${person.personId}'`)
  const sqlBefore = JSON.parse(balanceBeforeSql.result.trim()) as Record<string, unknown>
  const sqlAfter = JSON.parse(balanceAfterSql.result.trim()) as Record<string, unknown>
  const exactDates = JSON.stringify(refusal.dates) === JSON.stringify(attendanceDates)
  const importedDatesExact = JSON.stringify(liveImported.rows.map(row => row.date)) === JSON.stringify(attendanceDates)
  const copyGood = refusal.actionable && !refusal.containsInternalScreenCode
  const balanceSame = sqlBefore.available === sqlAfter.available
  const refusalVerified = created.status >= 200 && decision.status === 409 && request?.status === 'requested'
    && exactDates && importedDatesExact && copyGood && balanceSame && sqlAfter.requestStatus === 'requested'
  verdict = refusalVerified ? 'VERIFIED' : 'FAILED'
  report = {
    case: 1,
    alias: ALIAS,
    setup: { importedPositiveNonVoidedRowsBefore: liveImported, supplementalManualT1Attendance: setup, from: FROM, to: TO },
    result: { requestStatusUi: request?.status ?? 'missing', approvalStatus: decision.status, dates: refusal.dates,
      actionableArabic: copyGood, messageAr: refusal.messageAr, containsInternalScreenCode: refusal.containsInternalScreenCode,
      balanceBefore: sqlBefore, balanceAfter: sqlAfter, balanceUnchanged: balanceSame },
    expectedVsActual: [
      { behavior: 'imported positive attendance on exactly two contract-scoped workdays existed before request', expected: attendanceDates.join(', '), actual: liveImported.rows.map(row => row.date).join(', ') },
      { behavior: 'the rest day inside the range is not listed', expected: '2026-05-07, 2026-05-09', actual: refusal.dates.join(', ') },
      { behavior: 'approval refuses and request remains requested', expected: '409 / requested', actual: `${decision.status} / ${request?.status ?? 'missing'}` },
      { behavior: 'message names only the exact attendance dates and both routes with no screen codes', expected: attendanceDates.join(', '), actual: refusal.dates.join(', ') },
      { behavior: 'balance remains unchanged', expected: `${sqlBefore.available} (${(sqlBefore.balances as unknown[]).length} annual rows)`, actual: `${sqlAfter.available} (${(sqlAfter.balances as unknown[]).length} annual rows)` },
    ],
    evidence,
  }
  saveData('case1-annual-attendance-first', report)
  appendJourneyRow({
    started, finished: timestamp(), actor: 'HR-1 + attendance manager', screen: 'T-1 / P-5',
    action: 'annual attendance-first approval refusal',
    expected: 'P-5 refuses exact attended dates, gives both correction routes without screen codes, leaves request requested and balance unchanged',
    observed: `Imported attendance: ${liveImported.rows.map(row => row.date).join(', ')}; P-5 ${decision.status} / ${request?.status}; refusal dates ${refusal.dates.join(', ')}.`,
    evidence: [...evidence, balanceBeforeSql.path, balanceAfterSql.path], verdict,
  })
} finally {
  for (const item of traces) {
    const saved = await stopSanitizedTrace(item.context, item.filename)
    if (saved) evidence.push(saved)
  }
  await closeContext(hr.context)
  await closeContext(attendance.context)
  await browser.close()
}
process.stdout.write(`${JSON.stringify({ verdict, evidence, alias: ALIAS })}\n`)

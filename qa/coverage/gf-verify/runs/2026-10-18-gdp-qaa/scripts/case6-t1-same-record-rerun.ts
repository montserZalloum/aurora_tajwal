import { p5, t1, t7 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { openActor, personFor, saveData, saveShot, scopeFor, startTrace, stopSanitizedTrace, traceIdentifiers } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp_after_controls') throw new HarnessError('CONFIGURATION', 'T-1 same-record rerun must stay on the disposable control clone.')
const alias = 'D13'
const person = personFor(alias)
const scope = scopeFor(alias)
const date = '2026-05-07'
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'attendanceRows',(SELECT count(*)::int FROM attendance_record ar WHERE ar.person_id='${person.personId}'
      AND ar.employment_contract_id='${scope.contractId}' AND ar.entry_date=DATE '${date}' AND NOT ar.voided_by_reattribution),
    'payableSeconds',(SELECT COALESCE(SUM(ar.payable_seconds),0)::int FROM attendance_record ar WHERE ar.person_id='${person.personId}'
      AND ar.employment_contract_id='${scope.contractId}' AND ar.entry_date=DATE '${date}' AND NOT ar.voided_by_reattribution),
    'openConflictRows',(SELECT count(*)::int FROM review_queue_item qi WHERE qi.person_id='${person.personId}'
      AND qi.status='open' AND qi.kind='sick_leave_attendance_conflict' AND qi.subject_ref->>'entry_date'='${date}'))::text
`, { name: 'case6-t1-rerun-before', config })
const before = JSON.parse(beforeRaw.result.trim()) as Record<string, any>
if (before.database !== config.expectedDb || Number(before.attendanceRows) !== 1 || Number(before.payableSeconds) !== 43200
  || Number(before.openConflictRows) !== 1) throw new HarnessError('DATABASE_GUARD', 'T-1 rerun needs one 12-hour attendance row and one open annual conflict.')

const browser = await launchBrowser(config)
const attendance = await openActor(browser, 'U-140')
let trace: string | null = null
let rerun: Record<string, any> = {}
let t7After: Record<string, any> = {}
let screenshot = ''
try {
  await startTrace(attendance.context, 'GDP QA A control: re-submit the same T-1 attendance record and check conflict idempotency')
  const beforeDay = await t1.openPersonDay(attendance.page, { alias: person.jobNumber, date, siteName: scope.siteName,
    departmentName: scope.departmentName, contractId: scope.contractId }, { config })
  if (!beforeDay.recordId) throw new HarnessError('DATABASE_GUARD', 'T-1 does not expose the existing record for a same-record rerun.')
  traceIdentifiers.push(beforeDay.recordId)
  rerun = await t1.correctManualEntry(attendance.page, { alias: person.jobNumber, date, siteName: scope.siteName,
    departmentName: scope.departmentName, contractId: scope.contractId, clockIn: '08:00', clockOut: '20:01',
    reasonCode: 'خطأ إدخال — تصحيح', note: 'DERIVED GDP QA case 6 same-record T-1 rerun.' }, { config }) as unknown as Record<string, any>
  const queue = await t7.listQueueByKind(attendance.page, { kind: 'sick_leave_attendance_conflict', siteId: scope.siteId }, { config })
  const rows = queue.rows.filter(row => row.person_id === person.personId
    && String(row.subject_ref?.entry_date ?? row.date ?? '') === date)
  rows.forEach(row => { if (row.id) traceIdentifiers.push(row.id) })
  t7After = { itemCount: rows.length, dates: rows.map(row => String(row.subject_ref?.entry_date ?? row.date ?? '')).sort() }
  screenshot = await saveShot(attendance.page, alias, 'case6-t1-same-record-rerun')
} finally {
  trace = await stopSanitizedTrace(attendance.context, 'case6-t1-same-record-rerun.zip')
  await closeContext(attendance.context)
  await browser.close()
}
const afterRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'attendanceRows',(SELECT count(*)::int FROM attendance_record ar WHERE ar.person_id='${person.personId}'
      AND ar.employment_contract_id='${scope.contractId}' AND ar.entry_date=DATE '${date}' AND NOT ar.voided_by_reattribution),
    'payableSeconds',(SELECT COALESCE(SUM(ar.payable_seconds),0)::int FROM attendance_record ar WHERE ar.person_id='${person.personId}'
      AND ar.employment_contract_id='${scope.contractId}' AND ar.entry_date=DATE '${date}' AND NOT ar.voided_by_reattribution),
    'conflictRows',(SELECT count(*)::int FROM review_queue_item qi WHERE qi.person_id='${person.personId}'
      AND qi.kind='sick_leave_attendance_conflict' AND qi.subject_ref->>'entry_date'='${date}'),
    'openConflictRows',(SELECT count(*)::int FROM review_queue_item qi WHERE qi.person_id='${person.personId}'
      AND qi.status='open' AND qi.kind='sick_leave_attendance_conflict' AND qi.subject_ref->>'entry_date'='${date}'))::text
`, { name: 'case6-t1-rerun-after', config })
const after = JSON.parse(afterRaw.result.trim()) as Record<string, any>
const pass = rerun.status === 200 && Number(after.attendanceRows) === 1 && Number(after.payableSeconds) === 43260
  && Number(after.conflictRows) === 1 && Number(after.openConflictRows) === 1
  && Number(t7After.itemCount) === 1 && JSON.stringify(t7After.dates) === JSON.stringify([date])
const report = { case: 6, alias, derived: true, database: config.expectedDb, rerun: { status: rerun.status,
  cellText: rerun.cellText, expectedUpdatedHours: '12h 1m; same record key retained in T-1 action' },
  t7After, before: { attendanceRows: before.attendanceRows, payableSeconds: before.payableSeconds, openConflictRows: before.openConflictRows },
  after, screenshot, trace, sqlEvidence: [beforeRaw.path, afterRaw.path], verdict: pass ? 'PASS' : 'FAIL', classification: pass ? null : 'harness' }
saveData('case6-t1-same-record-rerun', report)
process.stdout.write(`${JSON.stringify(report)}\n`)
if (!pass) throw new HarnessError('DATABASE', 'The T-1 same-record rerun did not preserve one attendance row and one conflict.')

import { readFileSync } from 'node:fs'
import { p5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { openActor, personFor, saveData, saveShot, scopeFor, startTrace, stopSanitizedTrace } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new HarnessError('CONFIGURATION', 'Case 5 closed-month check requires the guarded qaa main database.')
const alias = 'D06'
const person = personFor(alias)
const scope = scopeFor(alias)
const requestId = executePsql(config, `BEGIN READ ONLY;
  SELECT id FROM leave_request WHERE person_id='${person.personId.replaceAll("'", "''")}'
    AND from_date=DATE '2026-05-03' AND to_date=DATE '2026-05-03' AND status='approved'
    AND leave_type_id=(SELECT id FROM leave_type WHERE name_ar='إجازة مرضية' AND archived_at IS NULL LIMIT 1)
  ORDER BY requested_at DESC LIMIT 1;
ROLLBACK;`, { applicationName: 'gdpa-closed-month-correction-request-lookup' }).trim()
if (!requestId) throw new HarnessError('DATABASE_GUARD', 'No approved DERIVED D06 sick request is available for closed-period correction control.')
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'periodStatus',ap.status,
    'approvedRequestCount',(SELECT count(*)::int FROM leave_request lr WHERE lr.person_id='${person.personId.replaceAll("'", "''")}'
      AND lr.from_date=DATE '2026-05-03' AND lr.to_date=DATE '2026-05-03' AND lr.status='approved'),
    'openCorrections',(SELECT count(*)::int FROM leave_correction lc WHERE lc.proposed_by=(SELECT id FROM user_account WHERE login='QA-GDPA-HR1') AND lc.status='proposed'),
    'attendanceRows',(SELECT count(*)::int FROM attendance_record ar WHERE ar.person_id='${person.personId.replaceAll("'", "''")}'
      AND ar.entry_date=DATE '2026-05-03' AND ar.voided_by_reattribution=false))::text
    FROM accounting_period ap JOIN department d ON d.id=ap.department_id
   WHERE ap.department_id='${scope.departmentId.replaceAll("'", "''")}' AND ap.year_month='2026-05'
`, { name: 'case5-closed-correction-before', config })
const before = JSON.parse(beforeRaw.result.trim()) as Record<string, any>
if (before.database !== config.expectedDb || before.periodStatus !== 'closed' || Number(before.approvedRequestCount) < 1
  || Number(before.openCorrections) !== 0 || Number(before.attendanceRows) !== 1) {
  throw new HarnessError('DATABASE_GUARD', 'Closed-month correction control preconditions did not match the closed May and approved worked-day request.')
}

const browser = await launchBrowser(config)
const hr1 = await openActor(browser, 'QA-GDPA-HR1', readFileSync('/tmp/gdpa-role-password-qa-lane-a', 'utf8').trim())
let trace: string | null = null
let attempt: Record<string, any> = {}
let screenshot = ''
try {
  await startTrace(hr1.context, 'GDP QA A case 5 closed-period approved-leave correction refusal')
  try {
    const result = await p5.proposeLeaveCorrection(hr1.page, { person: person.jobNumber, requestId, kind: 'cancel',
      reason: 'عمل الموظف خلال الإجازة', note: 'DERIVED G-93 case 5: closed-period correction guard check.', asOf: '2026-10-18' },
      { config, evidence: 'none' }) as unknown as Record<string, any>
    const correctionId = String(result.correctionId ?? '')
    const cleanup = correctionId ? await p5.withdrawLeaveCorrection(hr1.page, { person: person.jobNumber, correctionId }, { config }) as unknown as Record<string, any> : {}
    attempt = { result: 'accepted-unexpectedly', httpStatus: result.status, withdrawalHttpStatus: cleanup.status ?? null }
  } catch (error) {
    const detail = error && typeof error === 'object' ? error as Record<string, any> : {}
    attempt = { result: 'refused', kind: String(detail.kind ?? ''), httpStatus: Number(detail.status) || null,
      errorName: String(detail.name ?? ''), message: String(detail.message ?? '').replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/gi, '[redacted]') }
  }
  screenshot = await saveShot(hr1.page, alias, 'case5-closed-month-correction-attempt')
} finally {
  trace = await stopSanitizedTrace(hr1.context, 'case5-closed-period-correction.zip')
  await closeContext(hr1.context)
  await browser.close()
}
const afterRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'periodStatus',ap.status,
    'approvedRequestCount',(SELECT count(*)::int FROM leave_request lr WHERE lr.person_id='${person.personId.replaceAll("'", "''")}'
      AND lr.from_date=DATE '2026-05-03' AND lr.to_date=DATE '2026-05-03' AND lr.status='approved'),
    'openCorrections',(SELECT count(*)::int FROM leave_correction lc WHERE lc.proposed_by=(SELECT id FROM user_account WHERE login='QA-GDPA-HR1') AND lc.status='proposed'),
    'attendanceRows',(SELECT count(*)::int FROM attendance_record ar WHERE ar.person_id='${person.personId.replaceAll("'", "''")}'
      AND ar.entry_date=DATE '2026-05-03' AND ar.voided_by_reattribution=false))::text
    FROM accounting_period ap WHERE ap.department_id='${scope.departmentId.replaceAll("'", "''")}' AND ap.year_month='2026-05'
`, { name: 'case5-closed-correction-after', config })
const after = JSON.parse(afterRaw.result.trim()) as Record<string, any>
const refused = attempt.result === 'refused' && attempt.httpStatus === 409
const unchanged = after.periodStatus === 'closed' && after.approvedRequestCount === before.approvedRequestCount
  && after.openCorrections === before.openCorrections && after.attendanceRows === before.attendanceRows
const report = { case: 5, alias, derived: true, period: '2026-05', requestType: 'sick', periodStatusBefore: before.periodStatus,
  attempt, requestAndAttendanceUnchanged: unchanged, after, screenshot, trace, sqlEvidence: [beforeRaw.path, afterRaw.path],
  verdict: refused && unchanged ? 'PASS' : attempt.result === 'accepted-unexpectedly' ? 'FAIL' : 'PARTIAL',
  classification: refused && unchanged ? null : attempt.result === 'accepted-unexpectedly' ? 'product' : 'uncertain' }
saveData('case5-closed-month-correction', report)
process.stdout.write(`${JSON.stringify(report)}\n`)
if (attempt.result === 'accepted-unexpectedly') throw new HarnessError('DATABASE', 'Correction proposal was accepted on a closed month.')

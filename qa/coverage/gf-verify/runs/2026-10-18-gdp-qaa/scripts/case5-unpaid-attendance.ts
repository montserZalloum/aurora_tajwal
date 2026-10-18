import { readFileSync } from 'node:fs'
import path from 'node:path'
import { p5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { openActor, personFor, readSql, saveData, saveShot, scopeFor, startTrace, stopSanitizedTrace } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new HarnessError('CONFIGURATION', 'Case 5 requires the guarded qaa database.')
const alias = 'D02'
const person = personFor(alias)
const scope = scopeFor(alias)
const hrPassword = readFileSync('/tmp/gdpa-role-password-qa-lane-a', 'utf8').trim()
const hr2Password = readFileSync('/tmp/gdpa-hr2-password-qa-lane-a', 'utf8').trim()
const date = '2026-05-03'
const unpaidType = 'إجازة بدون راتب — DERIVED G-93'
const before = readSql('case5-unpaid-attendance-preflight', `
  SELECT json_build_object(
    'alias','${alias}','contract',json_build_object('payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,'attendanceType',ec.attendance_type),
    'rosterSeconds',(SELECT COALESCE(SUM(rd.required_seconds),0)::int FROM rostering_day(ARRAY['${scope.contractId}']::text[],DATE '${date}',DATE '${date}','payroll') rd),
    'attendance',(SELECT count(*)::int FROM attendance_record ar WHERE ar.person_id=p.id AND ar.employment_contract_id=ec.id
      AND ar.entry_date=DATE '${date}' AND ar.payable_seconds>0 AND NOT ar.voided_by_reattribution),
    'unpaidType',(SELECT json_build_object('kind',lt.kind,'zeroTierCount',count(*) FILTER (WHERE tier.pay_percentage=0))
      FROM leave_type lt LEFT JOIN leave_tier tier ON tier.leave_type_id=lt.id
      WHERE lt.name_ar='${unpaidType}' AND lt.archived_at IS NULL GROUP BY lt.id,lt.kind),
    'pendingUnpaidCount',(SELECT count(*)::int FROM leave_request lr JOIN leave_type lt ON lt.id=lr.leave_type_id
      WHERE lr.person_id=p.id AND lr.status='requested' AND lt.kind='unpaid' AND DATE '${date}' BETWEEN lr.from_date AND lr.to_date),
    'approvedUnpaidCount',(SELECT count(*)::int FROM leave_request lr JOIN leave_type lt ON lt.id=lr.leave_type_id
      WHERE lr.person_id=p.id AND lr.status='approved' AND lt.kind='unpaid' AND DATE '${date}' BETWEEN lr.from_date AND lr.to_date)
  )::text
  FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.id='${scope.contractId}'
  WHERE p.id='${person.personId}'
`)
const preflight = JSON.parse(before.result.trim()) as Record<string, any>
if (Number(preflight.rosterSeconds) <= 0 || Number(preflight.attendance) !== 1 || Number(preflight.pendingUnpaidCount) > 1
  || Number(preflight.approvedUnpaidCount) > 0
  || preflight.unpaidType?.kind !== 'unpaid' || Number(preflight.unpaidType?.zeroTierCount) < 1) {
  throw new HarnessError('DATABASE_GUARD', 'D02 May 3 or the existing 0% unpaid leave type did not meet the control preconditions.')
}
const browser = await launchBrowser(config)
const hr1 = await openActor(browser, 'QA-GDPA-HR1', hrPassword)
const hr2 = await openActor(browser, 'QA-GOLD05-HR2', hr2Password)
let created: Record<string, any> = {}
let approval: Record<string, any> = {}
let reusedPending = false
let traceProposer: string | null = null
let traceApprover: string | null = null
let screenshot: string | null = null
try {
  await startTrace(hr1.context, 'GDP QA A case 5 DERIVED unpaid leave over attended day proposer')
  await startTrace(hr2.context, 'GDP QA A case 5 DERIVED unpaid leave over attended day approver')
  const requests = await p5.readRequests(hr1.page, { person: person.jobNumber, asOf: '2026-10-18' }, { config })
  const pending = requests.filter((row) => row.leaveType === unpaidType && row.status === 'requested' && row.dateRange.includes('03/05/2026'))
  if (pending.length > 1) throw new HarnessError('DATABASE_GUARD', 'More than one matching DERIVED unpaid request is pending.')
  if (pending.length === 1) {
    created = { result: 'reused pending DERIVED request after the first approval attempt required tier evidence', requestId: pending[0]!.requestId }
    reusedPending = true
  } else {
    created = await p5.createRequest(hr1.page, { person: person.jobNumber, leaveType: unpaidType, from: date, to: date }, { config }) as unknown as Record<string, any>
  }
  if ((created.status !== undefined && (Number(created.status) < 200 || Number(created.status) >= 300)) || !created.requestId) throw new HarnessError('DATABASE', 'P-5 did not create or reuse the unpaid control request.')
  approval = await p5.approveRequest(hr2.page, { person: person.jobNumber, requestId: String(created.requestId), asOf: '2026-10-18',
    document: path.resolve(config.worktree, 'tools/e2e/fixtures/photo.png') }, { config }) as unknown as Record<string, any>
  screenshot = await saveShot(hr2.page, alias, 'case5-unpaid-approved-over-attendance')
} finally {
  traceProposer = await stopSanitizedTrace(hr1.context, 'case5-unpaid-proposer.zip')
  traceApprover = await stopSanitizedTrace(hr2.context, 'case5-unpaid-approver.zip')
  await closeContext(hr1.context)
  await closeContext(hr2.context)
  await browser.close()
}
const after = readSql('case5-unpaid-attendance-conflict-readback', `
  SELECT json_build_object(
    'approvedUnpaidRequests',(SELECT count(*)::int FROM leave_request lr JOIN leave_type lt ON lt.id=lr.leave_type_id
      WHERE lr.person_id=p.id AND lr.status='approved' AND lt.kind='unpaid' AND DATE '${date}' BETWEEN lr.from_date AND lr.to_date),
    'openConflictItems',(SELECT count(*)::int FROM review_queue_item q WHERE q.person_id=p.id AND q.status='open'
      AND q.subject_ref->>'entry_date'='${date}' AND q.kind LIKE '%leave%attendance%conflict%'),
    'attendance',(SELECT count(*)::int FROM attendance_record ar WHERE ar.person_id=p.id AND ar.employment_contract_id=ec.id
      AND ar.entry_date=DATE '${date}' AND ar.payable_seconds>0 AND NOT ar.voided_by_reattribution)
  )::text
  FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.id='${scope.contractId}' WHERE p.id='${person.personId}'
`)
const afterState = JSON.parse(after.result.trim()) as Record<string, number>
const passed = Number(approval.status) >= 200 && Number(approval.status) < 300
  && Number(afterState.approvedUnpaidRequests) === 1 && Number(afterState.openConflictItems) === 0
  && Number(afterState.attendance) === 1
const report = { case: 5, alias, derived: true, date, leaveType: unpaidType, actor: 'HR-1 proposer; HR-2 distinct approver',
  request: { status: created.status, approvalStatus: approval.status, requestType: 'unpaid', tierPayPercentage: 0 },
  preflight: { payRate: preflight.contract.payRate, payRateKind: preflight.contract.payRateKind,
    attendanceType: preflight.contract.attendanceType, rosterSeconds: preflight.rosterSeconds,
    positiveAttendanceRowsBefore: preflight.attendance, pendingUnpaidRowsBefore: preflight.pendingUnpaidCount,
    approvedUnpaidRowsBefore: preflight.approvedUnpaidCount },
  reusedPending,
  result: afterState, financialNote: 'Money recorded after recompute only; known OWNER-Q fixed-pay unpaid deduction was not filed.',
  traces: { proposer: traceProposer, approver: traceApprover }, screenshots: screenshot ? [screenshot] : [],
  sqlEvidence: [before.path, after.path], verdict: passed ? 'PASS' : 'FAIL', classification: passed ? null : 'product' }
saveData('case5-unpaid-attendance', report)
process.stdout.write(JSON.stringify({ verdict: report.verdict, request: report.request,
  preflight: report.preflight, result: report.result, traces: report.traces }) + '\n')
if (!passed) throw new HarnessError('DATABASE', 'The unpaid-leave attendance control created a conflict or failed to approve.')

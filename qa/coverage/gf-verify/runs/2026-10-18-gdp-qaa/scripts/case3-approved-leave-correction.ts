import { readFileSync } from 'node:fs'
import path from 'node:path'
import { p5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { openActor, personFor, readSql, saveData, saveShot, scopeFor, startTrace, stopSanitizedTrace } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp' || config.apiPort !== 3761 || config.appPort !== 4961) {
  throw new HarnessError('CONFIGURATION', 'Case 3 requires the guarded qaa DB and ports 3761/4961.')
}
const alias = 'D13'
const person = personFor(alias)
const scope = scopeFor(alias)
const hr1Password = readFileSync('/tmp/gdpa-role-password-qa-lane-a', 'utf8').trim()
const hr2Password = readFileSync('/tmp/gdpa-hr2-password-qa-lane-a', 'utf8').trim()
if (!hr1Password || !hr2Password) throw new HarnessError('CONFIGURATION', 'HR correction test credentials are unavailable.')

const requestSql = readSql('case3-find-approved-annual-request', `
  SELECT json_build_object('id',lr.id,'from',lr.from_date::text,'to',lr.to_date::text,'status',lr.status)::text
    FROM leave_request lr WHERE lr.person_id='${person.personId}' AND lr.from_date=DATE '2026-05-03'
      AND lr.to_date=DATE '2026-05-07' AND lr.status='approved'
      AND lr.leave_type_id=(SELECT id FROM leave_type WHERE name_ar='إجازة سنوية' AND archived_at IS NULL LIMIT 1)
    ORDER BY lr.requested_at DESC LIMIT 1
`)
const original = JSON.parse(requestSql.result.trim()) as { id: string; from: string; to: string; status: string }
if (!original.id || original.status !== 'approved' || original.from !== '2026-05-03' || original.to !== '2026-05-07') {
  throw new HarnessError('DATABASE_GUARD', 'The expected approved D13 annual request was not present for correction.')
}

const browser = await launchBrowser(config)
const hr1 = await openActor(browser, 'QA-GDPA-HR1', hr1Password)
const hr2 = await openActor(browser, 'QA-GOLD05-HR2', hr2Password)
const unauthorized = await openActor(browser, 'U-140')
const traces: Record<string, string | null> = { proposer: null, approver: null, unauthorized: null }
let beforeBalance: Record<string, unknown> | null = null
let afterBalance: Record<string, unknown> | null = null
let proposal: Record<string, any> | null = null
let selfApproval: Record<string, unknown> = {}
let unauthorizedRead: Record<string, unknown> = {}
let approval: Record<string, unknown> | null = null
let history: Record<string, any> | null = null
let screenshots: string[] = []
try {
  await startTrace(hr1.context, 'GDP QA A case 3 proposer preview and controlled correction')
  await startTrace(hr2.context, 'GDP QA A case 3 distinct HR correction approval')
  await startTrace(unauthorized.context, 'GDP QA A case 3 correction permission denial')
  beforeBalance = await p5.readSummary(hr1.page, { person: person.jobNumber, asOf: '2026-10-18', leaveType: 'إجازة سنوية' }, { config })
  proposal = await p5.proposeLeaveCorrection(hr1.page, { person: person.jobNumber, requestId: original.id, kind: 'replace',
    ranges: [{ from: '2026-05-05', to: '2026-05-07' }], reason: 'عمل الموظف خلال الإجازة',
    note: 'DERIVED G-93: retain clean annual dates after recording work on May 3 and 4.', asOf: '2026-10-18' },
    { config, evidence: 'none' }) as unknown as Record<string, any>
  screenshots.push(await saveShot(hr1.page, alias, 'case3-correction-proposed-preview'))
  if (proposal.status < 200 || proposal.status >= 300) throw new HarnessError('DATABASE', 'P-5 did not create the correction proposal.')
  try {
    const result = await p5.decideLeaveCorrection(hr1.page, { person: person.jobNumber, correctionId: proposal.correctionId, decision: 'approve' }, { config })
    selfApproval = { result: 'accepted-unexpectedly', status: result.status }
  } catch (error) {
    const detail = error && typeof error === 'object' ? error as Record<string, any> : {}
    selfApproval = { result: 'refused', kind: String(detail.kind ?? ''), status: Number(detail.status) || null }
  }
  screenshots.push(await saveShot(hr1.page, alias, 'case3-self-approval-refused'))
  try {
    const actionView = await p5.inspectRequestActions(unauthorized.page, { person: person.jobNumber, requestId: original.id, asOf: '2026-10-18' }, { config })
    unauthorizedRead = { result: 'read', requestStatus: actionView.status,
      correctionActionVisible: actionView.buttonLabels.some(label => label.includes('تصحيح إجازة معتمدة')),
      buttonCount: actionView.buttonLabels.length }
  } catch (error) {
    const detail = error && typeof error === 'object' ? error as Record<string, any> : {}
    unauthorizedRead = { result: 'screen-hidden-or-forbidden', correctionActionVisible: false,
      kind: String(detail.kind ?? ''), status: Number(detail.status) || null }
  }
  screenshots.push(await saveShot(unauthorized.page, alias, 'case3-correction-action-hidden'))
  if (selfApproval.result !== 'refused' || unauthorizedRead.correctionActionVisible !== false) {
    throw new HarnessError('DATABASE', 'The proposer self-approval or unauthorized correction control was not refused.')
  }
  approval = await p5.decideLeaveCorrection(hr2.page, { person: person.jobNumber, correctionId: proposal.correctionId, decision: 'approve' },
    { config, evidence: 'none' }) as unknown as Record<string, unknown>
  screenshots.push(await saveShot(hr2.page, alias, 'case3-correction-approved-hr2'))
  history = await p5.readLeaveHistory(hr2.page, { person: person.jobNumber, asOf: '2026-10-18' }, { config }) as unknown as Record<string, any>
  afterBalance = await p5.readSummary(hr2.page, { person: person.jobNumber, asOf: '2026-10-18', leaveType: 'إجازة سنوية' }, { config })
  screenshots.push(await saveShot(hr2.page, alias, 'case3-correction-history-and-balance'))
} finally {
  traces.proposer = await stopSanitizedTrace(hr1.context, 'case3-correction-proposer.zip')
  traces.approver = await stopSanitizedTrace(hr2.context, 'case3-correction-hr2-approval.zip')
  traces.unauthorized = await stopSanitizedTrace(unauthorized.context, 'case3-correction-permission-denial.zip')
  await closeContext(hr1.context)
  await closeContext(hr2.context)
  await closeContext(unauthorized.context)
  await browser.close()
}

const afterRaw = readSql('case3-correction-final-readback', `
  WITH target AS (
    SELECT p.id person_id,ec.id contract_id,ec.legal_entity_id,ec.department_id
      FROM person p JOIN employment_contract ec ON ec.person_id=p.id AND ec.status='active'
     WHERE p.id='${person.personId}' AND ec.id='${scope.contractId}'
  )
  SELECT json_build_object(
    'requests',COALESCE((SELECT json_agg(json_build_object('status',lr.status,'from',lr.from_date::text,'to',lr.to_date::text,
      'days',lr.days::text,'entitlementDaysTaken',lr.entitlement_days_taken::text,'tierApplied',lr.tier_applied)
      ORDER BY lr.from_date,lr.requested_at) FROM leave_request lr JOIN target t ON t.person_id=lr.person_id
      WHERE lr.leave_type_id=(SELECT id FROM leave_type WHERE name_ar='إجازة سنوية' AND archived_at IS NULL LIMIT 1)
        AND (lr.from_date=DATE '2026-05-03' AND lr.to_date=DATE '2026-05-07'
          OR lr.from_date=DATE '2026-05-05' AND lr.to_date=DATE '2026-05-07')),'[]'::json),
    'balance',(SELECT json_build_object('opening',COALESCE(SUM(lb.opening_days),0)::text,'accrued',COALESCE(SUM(lb.accrued),0)::text,
      'taken',COALESCE(SUM(lb.taken),0)::text,'adjusted',COALESCE(SUM(lb.adjusted),0)::text,
      'available',COALESCE(SUM(lb.opening_days+lb.accrued-lb.taken+lb.adjusted),0)::text)
      FROM leave_balance lb JOIN target t ON t.person_id=lb.person_id AND t.legal_entity_id=lb.legal_entity_id
      WHERE lb.leave_type_id=(SELECT id FROM leave_type WHERE name_ar='إجازة سنوية' AND archived_at IS NULL LIMIT 1)
        AND lb.as_of<=DATE '2026-10-18'),
    'attendance',(SELECT COALESCE(json_agg(json_build_object('date',ar.entry_date::text,'payableSeconds',ar.payable_seconds,
      'source',ar.source_flag,'voided',ar.voided_by_reattribution) ORDER BY ar.entry_date),'[]'::json)
      FROM attendance_record ar JOIN target t ON t.person_id=ar.person_id AND t.contract_id=ar.employment_contract_id
      WHERE ar.entry_date=ANY(ARRAY[DATE '2026-05-03',DATE '2026-05-04'])),
    'conflicts',(SELECT COALESCE(json_agg(json_build_object('date',q.subject_ref->>'entry_date','status',q.status,
      'resolutionKind',q.resolution_kind,'resolvedBySystem',q.resolved_by='system',
      'auditRows',(SELECT count(*)::int FROM audit_event ae WHERE ae.entity_type='review_queue_item' AND ae.entity_id=q.id
        AND ae.after::text LIKE '%condition_cleared%')) ORDER BY q.subject_ref->>'entry_date'),'[]'::json)
      FROM review_queue_item q JOIN target t ON t.person_id=q.person_id
      WHERE q.kind='sick_leave_attendance_conflict' AND q.subject_ref->>'entry_date'=ANY(ARRAY['2026-05-03','2026-05-04'])),
    'runs',(SELECT COALESCE(json_agg(json_build_object('versionKind',r.version_kind,'sequence',r.sequence,'status',r.status,
      'inputChanged',r.input_change_at IS NOT NULL,'leaveCorrectionEvents',
      (SELECT count(*)::int FROM payroll_run_input_change_event e WHERE e.payroll_run_id=r.id AND e.source_kind='leave_correction'))
      ORDER BY r.started_at),'[]'::json)
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      WHERE ap.department_id='${scope.departmentId}' AND ap.year_month='2026-05')
  )::text
`)
const readback = JSON.parse(afterRaw.result.trim()) as Record<string, any>
const requests = readback.requests as Array<Record<string, any>>
const orig = requests.find(row => row.from === '2026-05-03' && row.to === '2026-05-07')
const replacement = requests.find(row => row.from === '2026-05-05' && row.to === '2026-05-07')
const balance = readback.balance as Record<string, string>
const conflicts = readback.conflicts as Array<Record<string, any>>
const runs = readback.runs as Array<Record<string, any>>
const uiBefore = (beforeBalance?.balances as Array<Record<string, any>> | undefined)?.find(row => String(row.leaveType).includes('سنوية'))
const uiAfter = (afterBalance?.balances as Array<Record<string, any>> | undefined)?.find(row => String(row.leaveType).includes('سنوية'))
const beforeAvailable = Number(String(uiBefore?.available ?? 'NaN').replace(',', '.'))
const afterAvailable = Number(balance.available)
const historyRows = (history?.requestRows as Array<Record<string, any>> | undefined) ?? []
const originalInHistory = historyRows.some(row => row.requestId === original.id && row.status === 'superseded')
const replacementHistory = historyRows.some(row => row.status === 'approved'
  && String(row.dateRange).includes('05/05/2026') && String(row.dateRange).includes('07/05/2026'))
const passed = proposal.attendedDates?.length === 2
  && JSON.stringify([...proposal.attendedDates].sort()) === JSON.stringify(['2026-05-03', '2026-05-04'])
  && selfApproval.result === 'refused' && unauthorizedRead.correctionActionVisible === false
  && Number(approval?.status) >= 200 && orig?.status === 'superseded' && replacement?.status === 'approved'
  && Math.abs(afterAvailable - beforeAvailable - 2) < 0.011
  && Math.abs(afterAvailable - (Number(balance.opening) + Number(balance.accrued) - Number(balance.taken) + Number(balance.adjusted))) < 0.011
  && conflicts.length === 2 && conflicts.every(row => row.status === 'resolved' && row.resolutionKind === 'condition_cleared'
    && row.resolvedBySystem && Number(row.auditRows) >= 1)
  && runs.length === 2 && runs.every(row => row.inputChanged && Number(row.leaveCorrectionEvents) >= 1)
  && originalInHistory && replacementHistory
  && (readback.attendance as Array<Record<string, any>>).length === 2
  && (readback.attendance as Array<Record<string, any>>).every(row => Number(row.payableSeconds) === 43200 && !row.voided)
const report = { case: 3, alias, derived: true, actor: 'HR-1 proposer; HR-2 distinct approver; U-140 no correction permission',
  correction: { status: proposal.status, kind: proposal.kind, retainedRanges: proposal.ranges,
    previewAttendanceDates: proposal.attendedDates, reason: 'employee_worked',
    originalStatus: orig?.status ?? null, replacementStatus: replacement?.status ?? null,
    originalSupersededVisibleInHistory: originalInHistory, retainedReplacementVisibleInHistory: replacementHistory,
    historyRows: historyRows.map(row => ({ leaveType: row.leaveType, dateRange: row.dateRange, status: row.status })),
    correctionHistory: history?.correctionRows ?? [], approvalHttpStatus: approval?.status ?? null },
  controls: { selfApproval, unauthorized: unauthorizedRead },
  balance: { beforeAvailable: Number.isFinite(beforeAvailable) ? beforeAvailable : null,
    opening: balance.opening, accrued: balance.accrued, taken: balance.taken, adjusted: balance.adjusted,
    afterAvailable: afterAvailable.toFixed(2), restoredDays: Number((afterAvailable - beforeAvailable).toFixed(2)),
    independentFormula: 'opening + accrued − taken + adjusted', uiAfterAvailable: uiAfter?.available ?? null },
  attendance: readback.attendance, conflicts, staleRuns: runs, traces, screenshots, sqlEvidence: [requestSql.path, afterRaw.path],
  verdict: passed ? 'VERIFIED' : 'FAILED', classification: passed ? null : 'product' }
saveData('case3-approved-leave-correction', report)
process.stdout.write(`${JSON.stringify({ verdict: report.verdict, previewDates: proposal.attendedDates,
  controls: report.controls, correction: report.correction, balance: report.balance,
  conflicts, staleRuns: runs, traceCount: Object.values(traces).filter(Boolean).length })}\n`)
if (!passed) throw new HarnessError('DATABASE', 'Approved-leave correction readback did not match the G-93 correction oracle.')

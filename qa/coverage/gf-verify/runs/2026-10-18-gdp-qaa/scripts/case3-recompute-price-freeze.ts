import { readFileSync } from 'node:fs'
import { p2, p4 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { gotoScreen } from '../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { openActor, personFor, saveData, saveShot, scopeFor, startTrace, stopSanitizedTrace } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new HarnessError('CONFIGURATION', 'Case 3 recompute requires the guarded qaa database.')
const payrollPassword = readFileSync('/tmp/gdpa-role-password-qa-lane-a', 'utf8').trim()
const scope = scopeFor('D13')
const annual = personFor('D13')
const unpaid = personFor('D02')
const pre = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'periodStatus',(SELECT status FROM accounting_period WHERE department_id='${scope.departmentId}' AND year_month='2026-05'),
    'openPaidLeaveConflicts',(SELECT count(*)::int FROM review_queue_item q
      WHERE q.department_id='${scope.departmentId}' AND q.status='open' AND q.kind LIKE '%leave%attendance%conflict%'),
    'stalePaymentRuns',(SELECT count(*)::int FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      WHERE ap.department_id='${scope.departmentId}' AND ap.year_month='2026-05' AND r.version_kind='payment'
        AND r.input_change_at IS NOT NULL AND r.status='completed'),
    'approvedUnpaidOverD02Attendance',(SELECT count(*)::int FROM leave_request lr JOIN leave_type lt ON lt.id=lr.leave_type_id
      WHERE lr.person_id='${unpaid.personId}' AND lr.status='approved' AND lt.kind='unpaid'
        AND DATE '2026-05-03' BETWEEN lr.from_date AND lr.to_date))::text
`, { name: 'case3-recompute-preflight', config })
const preflight = JSON.parse(pre.result.trim()) as Record<string, any>
if (preflight.database !== config.expectedDb || preflight.periodStatus !== 'open'
  || Number(preflight.openPaidLeaveConflicts) !== 0 || Number(preflight.stalePaymentRuns) < 1
  || Number(preflight.approvedUnpaidOverD02Attendance) !== 1) {
  throw new HarnessError('DATABASE_GUARD', 'Recompute preconditions (open period, resolved conflicts, stale run, unpaid control) differ.')
}
const browser = await launchBrowser(config)
const payroll = await openActor(browser, 'QA-GDPA-PAYROLL', payrollPassword)
let trace: string | null = null
let runs: Array<Record<string, any>> = []
let paymentRunId = ''
let d13Slip: Record<string, any> = {}
let d02Slip: Record<string, any> = {}
let freeze: Record<string, any> = {}
let screenshots: string[] = []
try {
  await startTrace(payroll.context, 'GDP QA A case 3 recompute after correction and freeze')
  await gotoScreen(payroll.page, 'P-2', {}, { config })
  for (const stage of ['audit', 'payment'] as const) {
    const result = await p2.runPayroll(payroll.page, { month: '2026-05', scope: scope.departmentId, stage }, {
      config, evidence: 'shot', evidenceKey: `case3-recompute-${stage}` }) as unknown as Record<string, any>
    runs.push({ stage, sequence: Number(result.sequence), status: String(result.status ?? '') })
    if (stage === 'payment') paymentRunId = String(result.id ?? '')
    screenshots.push(await saveShot(payroll.page, 'D13', `case3-recompute-${stage}`))
  }
  const paymentRun = runs.find((row) => row.stage === 'payment')
  if (!paymentRun?.sequence || !paymentRunId) throw new HarnessError('DATABASE', 'P-2 did not complete a new payment run.')
  if (!paymentRunId) throw new HarnessError('SELECTOR_NOT_FOUND', 'P-2 did not expose the new payment run row key.')
  freeze = await p2.freezeRun(payroll.page, { runId: paymentRunId, sequence: paymentRun.sequence, month: '2026-05',
    scope: scope.departmentId, reason: 'DERIVED G-93: freeze after annual correction and sick R8 conflict resolution.' }, { config }) as unknown as Record<string, any>
  screenshots.push(await saveShot(payroll.page, 'D13', 'case3-recompute-freeze-succeeded'))
  await gotoScreen(payroll.page, 'P-4', {}, { config })
  d13Slip = await p4.readPayslip(payroll.page, { person: annual.jobNumber, month: '2026-05' }, { config }) as unknown as Record<string, any>
  d02Slip = await p4.readPayslip(payroll.page, { person: unpaid.jobNumber, month: '2026-05' }, { config }) as unknown as Record<string, any>
  screenshots.push(await saveShot(payroll.page, 'D13', 'case3-d13-corrected-payslip'))
  screenshots.push(await saveShot(payroll.page, 'D02', 'case5-unpaid-payslip-money'))
} finally {
  trace = await stopSanitizedTrace(payroll.context, 'case3-recompute-pricing-freeze.zip')
  await closeContext(payroll.context)
  await browser.close()
}
const after = readonlyQuery(`
  WITH latest AS (
    SELECT r.id,r.sequence,r.version_kind,r.status,r.frozen,r.input_change_at
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id='${scope.departmentId}' AND ap.year_month='2026-05' AND r.version_kind='payment'
     ORDER BY r.started_at DESC LIMIT 1
  )
  SELECT json_build_object('database',current_database(),
    'paymentRun',(SELECT json_build_object('sequence',sequence,'versionKind',version_kind,'status',status,'frozen',frozen,
      'stale',input_change_at IS NOT NULL) FROM latest),
    'slips',(SELECT json_build_object('total',count(*)::int,'held',count(*) FILTER (WHERE ps.status='held')::int,
      'computed',count(*) FILTER (WHERE ps.status='computed')::int,'d13Count',count(*) FILTER (WHERE ps.person_id='${annual.personId}')::int,
      'd13Status',max(ps.status::text) FILTER (WHERE ps.person_id='${annual.personId}'),
      'd02Count',count(*) FILTER (WHERE ps.person_id='${unpaid.personId}')::int,'d02Status',max(ps.status::text) FILTER (WHERE ps.person_id='${unpaid.personId}')
    ) FROM payslip ps JOIN latest l ON l.id=ps.payroll_run_id))::text
`, { name: 'case3-recompute-final-p2-readback', config })
const readback = JSON.parse(after.result.trim()) as Record<string, any>
const safeLines = (slip: Record<string, any>) => ((slip.lines as Array<Record<string, any>> | undefined) ?? []).map((line) => ({
  type: line.type, quantity: line.quantity, rate: line.rate, amount: line.amount,
}))
const d13BasicLines = safeLines(d13Slip).filter((line) => /أساسي|عادي/.test(String(line.type)))
const d13AnnualLines = safeLines(d13Slip).filter((line) => /إجازة سنوية/.test(String(line.type)))
const noUnexpectedZeroRows = d13Slip.status !== 'محجوب' && d13Slip.status !== 'محجوب بالكامل'
const correctionPricing = { independent: { dailyRate: '450 ÷ 27 ÷ 12 = 1.388888… JOD/hour',
  basicForTwoWorkedDays: '2 × 12 × 1.388888… = 33.3333 JOD',
  annualForThreeRetainedDays: '3 × 12 × 1.388888… × 100% = 50.0000 JOD',
  subtotal: '83.3333 JOD', rule: 'BR-10b, PD-749, PD-760, PD-765' },
  observedSlip: { status: d13Slip.status, net: d13Slip.net, basicLines: d13BasicLines, annualLeaveLines: d13AnnualLines,
    lineCount: safeLines(d13Slip).length },
  d02UnpaidMoney: { status: d02Slip.status, net: d02Slip.net, lines: safeLines(d02Slip),
    note: 'Observed money only; fixed-pay unpaid deduction remains OWNER-Q and was not filed.' } }
const report = { case: 3, alias: 'D13', derived: true, actor: 'QA-GDPA-PAYROLL', preflight: {
  openPaidLeaveConflicts: preflight.openPaidLeaveConflicts, stalePaymentRuns: preflight.stalePaymentRuns,
  approvedUnpaidOverD02Attendance: preflight.approvedUnpaidOverD02Attendance }, runs,
  payment: readback.paymentRun, slips: readback.slips, correctionPricing, freeze: { status: freeze.status, sequence: paymentRunSequence() },
  screenshots, trace, sqlEvidence: [pre.path, after.path],
  verdict: noUnexpectedZeroRows && readback.paymentRun?.frozen && Number(readback.slips?.d13Count) === 1 ? 'PASS' : 'FAIL',
  classification: noUnexpectedZeroRows && readback.paymentRun?.frozen && Number(readback.slips?.d13Count) === 1 ? null : 'product' }
function paymentRunSequence(): number | null { return runs.find((row) => row.stage === 'payment')?.sequence ?? null }
saveData('case3-recompute-price-freeze', report)
process.stdout.write(JSON.stringify({ verdict: report.verdict, runs: report.runs, payment: report.payment, slips: report.slips,
  correctionPricing: report.correctionPricing, freeze: report.freeze, trace }) + '\n')
if (report.verdict !== 'PASS') throw new HarnessError('DATABASE', 'Post-correction recompute/pricing/freeze evidence did not match the expected outcome.')

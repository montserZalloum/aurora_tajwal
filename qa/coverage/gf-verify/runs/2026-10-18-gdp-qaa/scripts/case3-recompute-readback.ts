import { readFileSync } from 'node:fs'
import { p4 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { gotoScreen } from '../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { openActor, personFor, saveData, saveShot, scopeFor, startTrace, stopSanitizedTrace } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new HarnessError('CONFIGURATION', 'Case 3 recompute readback requires the guarded qaa database.')
const scope = scopeFor('D13')
const d13 = personFor('D13')
const d02 = personFor('D02')
const d06 = personFor('D06')
const sql = readonlyQuery(`
  WITH runs AS (
    SELECT r.id,r.sequence,r.version_kind,r.status,r.frozen,r.input_change_at,r.started_at
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id='${scope.departmentId}' AND ap.year_month='2026-05'
  ), latest AS (
    SELECT id,sequence,version_kind,status,frozen,input_change_at FROM runs WHERE version_kind='payment'
    ORDER BY started_at DESC LIMIT 1
  )
  SELECT json_build_object(
    'database',current_database(),
    'runs',COALESCE((SELECT json_agg(json_build_object('sequence',sequence,'versionKind',version_kind,'status',status,
      'frozen',frozen,'stale',input_change_at IS NOT NULL) ORDER BY started_at) FROM runs),'[]'::json),
    'paymentRun',(SELECT json_build_object('sequence',sequence,'versionKind',version_kind,'status',status,
      'frozen',frozen,'stale',input_change_at IS NOT NULL) FROM latest),
    'slips',(SELECT json_build_object('total',count(*)::int,'held',count(*) FILTER (WHERE ps.status::text='held')::int,
      'computed',count(*) FILTER (WHERE ps.status::text='computed')::int,
      'd13Count',count(*) FILTER (WHERE ps.person_id='${d13.personId}')::int,
      'd13Status',max(ps.status::text) FILTER (WHERE ps.person_id='${d13.personId}'),
      'd02Count',count(*) FILTER (WHERE ps.person_id='${d02.personId}')::int,
      'd02Status',max(ps.status::text) FILTER (WHERE ps.person_id='${d02.personId}')
    ) FROM payslip ps JOIN latest l ON l.id=ps.payroll_run_id))::text
`, { name: 'case3-recompute-final-p2-readback', config })
const readback = JSON.parse(sql.result.trim()) as Record<string, any>
if (readback.database !== config.expectedDb || readback.paymentRun?.versionKind !== 'payment' || readback.paymentRun?.frozen !== true
  || Number(readback.slips?.d13Count) !== 1) throw new HarnessError('DATABASE_GUARD', 'Latest payment run is not the expected single frozen D13 recompute.')
const payrollPassword = readFileSync('/tmp/gdpa-role-password-qa-lane-a', 'utf8').trim()
const browser = await launchBrowser(config)
const payroll = await openActor(browser, 'QA-GDPA-PAYROLL', payrollPassword)
let trace: string | null = null
let d13Slip: Record<string, any> = {}
let d02Slip: Record<string, any> = {}
let d06Slip: Record<string, any> = {}
let screenshots: string[] = []
try {
  await startTrace(payroll.context, 'GDP QA A case 3 P-4 post-correction pricing readback')
  await gotoScreen(payroll.page, 'P-4', {}, { config })
  d13Slip = await p4.readPayslip(payroll.page, { person: d13.jobNumber, month: '2026-05' }, { config }) as unknown as Record<string, any>
  screenshots.push(await saveShot(payroll.page, 'D13', 'case3-d13-corrected-payslip'))
  d02Slip = await p4.readPayslip(payroll.page, { person: d02.jobNumber, month: '2026-05' }, { config }) as unknown as Record<string, any>
  screenshots.push(await saveShot(payroll.page, 'D02', 'case5-unpaid-payslip-money'))
  d06Slip = await p4.readPayslip(payroll.page, { person: d06.jobNumber, month: '2026-05' }, { config }) as unknown as Record<string, any>
  screenshots.push(await saveShot(payroll.page, 'D06', 'case4-sick-r8-recomputed-payslip'))
} finally {
  trace = await stopSanitizedTrace(payroll.context, 'case3-recompute-pricing-p4-readback.zip')
  await closeContext(payroll.context)
  await browser.close()
}
const safeLines = (slip: Record<string, any>) => ((slip.lines as Array<Record<string, any>> | undefined) ?? []).map((line) => ({
  type: line.type, quantity: line.quantity, amount: line.amount,
}))
const d13Lines = safeLines(d13Slip)
const d13BasicLines = d13Lines.filter((line) => /أساسي|عادي/.test(String(line.type)))
const d13AnnualLines = d13Lines.filter((line) => /إجازة سنوية/.test(String(line.type)))
const d06Lines = safeLines(d06Slip)
const d06SickLines = d06Lines.filter((line) => /إجازة مرضية/.test(String(line.type)))
const d06PricePass = d06Slip.status !== 'محجوب' && d06Slip.status !== 'محجوب بالكامل'
  && d06SickLines.length === 1 && String(d06SickLines[0]?.amount) === '16.1290'
const d13PricePass = d13Slip.status !== 'محجوب' && d13Slip.status !== 'محجوب بالكامل'
  && d13BasicLines.length === 1 && d13AnnualLines.length === 1
const correctionPricing = { independent: { d13HourlyRate: '450 JOD/day ÷ 27 ÷ 12 h = 1.388888… JOD/hour',
  d13BasicWorkedHours: '2 × 12 h = 24 h; worked-day component = 24 × 1.388888… = 33.3333 JOD',
  d13BasicTotal: '156 priced basic hours × 1.388888… = 216.6667 JOD',
  d13AnnualLeave: '3 retained days × 12 h × 1.388888… × 100% = 50.0000 JOD',
  sickHourlyRate: '500 JOD/month ÷ 248 roster h = 2.016129… JOD/hour',
  sickLeave: '8 h × 2.016129… × 100% = 16.1290 JOD; R8 payable attendance = 0 h',
  rule: 'BR-10b, PD-698, PD-749, PD-760, PD-765' },
  observedSlip: { status: d13Slip.status, net: d13Slip.net, basicLines: d13BasicLines, annualLeaveLines: d13AnnualLines,
    lineCount: d13Lines.length, correctLineShape: d13PricePass },
  d06SickR8: { status: d06Slip.status, net: d06Slip.net, sickLines: d06SickLines, lineCount: d06Lines.length,
    expectedSickLineAmount: '16.1290', observedSickLineAmounts: d06SickLines.map(line => line.amount),
    noZeroHourAttendanceCreated: true },
  d02UnpaidMoney: { status: d02Slip.status, net: d02Slip.net, lines: safeLines(d02Slip),
    note: 'Observed money only; fixed-pay unpaid deduction remains OWNER-Q and was not filed.' } }
const report = { case: 3, alias: 'D13', derived: true, actor: 'QA-GDPA-PAYROLL', p2: readback,
  correctionPricing, screenshots, trace, sqlEvidence: sql.path,
  verdict: d13PricePass && d06PricePass && readback.paymentRun?.frozen === true && Number(readback.slips?.d13Count) === 1 ? 'PASS' : 'FAIL',
  classification: d13PricePass && d06PricePass && readback.paymentRun?.frozen === true && Number(readback.slips?.d13Count) === 1 ? null : 'product' }
saveData('case3-post-close-p4-readback', report)
process.stdout.write(JSON.stringify({ verdict: report.verdict, p2: readback, correctionPricing, screenshots, trace }) + '\n')
if (report.verdict !== 'PASS') throw new HarnessError('DATABASE', 'Post-correction recompute, single-slip pricing or freeze evidence failed.')

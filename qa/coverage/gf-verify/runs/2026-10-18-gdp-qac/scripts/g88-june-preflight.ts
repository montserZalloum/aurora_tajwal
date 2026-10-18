import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import {
  ALIAS,
  TARGET_ADVANCE_VOUCHER,
  loadPrivateTarget,
  privateRead,
  readback,
  saveJson,
} from './g88-support.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = config.expectedDb
if (config.expectedDb !== database || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 June preflight requires the guarded GDP-QAC clone and its assigned ports.')
}

const target = await loadPrivateTarget(config)
const state = readback(config, `WITH target AS (
    SELECT p.id AS person_id,ec.id AS contract_id,ec.effective_from,ec.effective_to,
      ec.attendance_type,ec.pay_rate_kind,ec.pay_rate
    FROM advance a JOIN person p ON p.id=a.person_id
    JOIN employment_contract ec ON ec.id=p.primary_contract_id
    WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'
  ), unpaid AS (
    SELECT ai.sequence,ai.amount,ai.due_period,ai.posted_payslip_line_id,
      ai.allocation_payroll_run_id,ai.allocation_pay_cycle_id,
      (a.voucher_no='${TARGET_ADVANCE_VOUCHER}') AS is_target
    FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id
    JOIN target t ON t.person_id=a.person_id
    WHERE ai.cancelled_at IS NULL AND ai.posted_payslip_line_id IS NULL AND a.status='disbursed'
  ), cycles AS (
    SELECT DISTINCT c.id,c.period_start,c.period_end
    FROM target t JOIN pay_cycle_participation pp ON pp.employment_contract_id=t.contract_id
    JOIN pay_cycle c ON c.id=pp.pay_cycle_id
    WHERE c.kind='free_date' AND c.period_start < DATE '2026-07-01' AND c.period_end > DATE '2026-06-01'
  ), tie_groups AS (
    SELECT period_start FROM cycles GROUP BY period_start HAVING count(*)>1
  )
  SELECT json_build_object(
    'database',current_database(),'alias','${ALIAS}',
    'contract',(SELECT json_build_object('from',effective_from::text,'to',effective_to::text,
      'attendanceType',attendance_type,'payRateKind',pay_rate_kind,'payRate',pay_rate::text,
      'coversJune',effective_from <= DATE '2026-06-01' AND (effective_to IS NULL OR effective_to > DATE '2026-06-30')) FROM target),
    'attendance',(SELECT json_build_object('count',count(*),'distinctDates',count(DISTINCT ar.entry_date),
      'payableSeconds',coalesce(sum(ar.payable_seconds),0)::int)
      FROM target t JOIN attendance_record ar ON ar.person_id=t.person_id
      WHERE ar.entry_date >= DATE '2026-06-01' AND ar.entry_date < DATE '2026-07-01'),
    'unpaidInstallments',(SELECT coalesce(json_agg(json_build_object('amount',amount::text,'duePeriod',due_period,
      'isTarget',is_target,'hasPayrollOwner',allocation_payroll_run_id IS NOT NULL,
      'hasCycleOwner',allocation_pay_cycle_id IS NOT NULL) ORDER BY due_period,sequence),'[]'::json) FROM unpaid),
    'unpaidDueInJune',(SELECT coalesce(sum(amount),0)::text FROM unpaid WHERE due_period<='2026-06'),
    'target',(SELECT json_build_object('amount',amount::text,'duePeriod',due_period,'posted',posted_payslip_line_id IS NOT NULL)
      FROM unpaid WHERE is_target),
    'eligibleJuneCycles',(SELECT coalesce(json_agg(json_build_object('periodStart',period_start::text,'periodEnd',period_end::text)
      ORDER BY period_start,period_end),'[]'::json) FROM cycles),
    'equalStartPairCount',(SELECT count(*) FROM tie_groups),
    'mayStatutoryBaseline',(SELECT json_build_object('incomeTax',coalesce(sum(pl.amount) FILTER (WHERE pl.line_type='income_tax'),0)::text,
      'employeeSs',coalesce(sum(pl.amount) FILTER (WHERE pl.line_type='social_security'),0)::text)
      FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
      JOIN payslip s ON s.payroll_run_id=pr.id JOIN target t ON t.person_id=s.person_id
      JOIN payslip_line pl ON pl.payslip_id=s.id
      WHERE ap.year_month='2026-05' AND pr.version_kind='payment' AND pr.pay_cycle_id IS NULL)
  )::text`, 'g88-june-preflight')

const expectedDailyRate = Number(target.payRate)
const workingDays = Number(state.attendance.distinctDates)
const payableHours = Number(state.attendance.payableSeconds) / 3600
const expectedHourlyRate = expectedDailyRate / 12
const expectedBasic = Math.round(payableHours * expectedHourlyRate * 10_000) / 10_000
const targetAmount = Number(state.target.amount)
const pass = state.contract.coversJune === true && state.contract.attendanceType === 'يوميات'
  && state.contract.payRateKind === 'daily' && state.contract.payRate === '20.0000'
  && state.attendance.count === 22 && state.attendance.distinctDates === 22
  && Number(state.attendance.payableSeconds) === 22 * 12 * 3600 && payableHours === 264
  && state.target.duePeriod === '2026-06' && state.target.posted === false
  && state.unpaidInstallments.length === 1 && state.unpaidInstallments[0].isTarget === true
  && Number(state.unpaidDueInJune) === targetAmount && expectedBasic >= targetAmount
  && Number(state.mayStatutoryBaseline.incomeTax) === 0 && Number(state.mayStatutoryBaseline.employeeSs) === 0

const oracle = {
  ruleBasis: {
    PD394: 'The cap is the person-level summed net before advance recovery, after SS and tax; scheduled instalments are whole-or-carried-forward.',
    PD762: 'The earliest-starting eligible cycle owns a carried instalment; equal period_start ties go to lower cycle ID.',
  },
  arithmetic: {
    workingDays,
    payableHours,
    dailyRate: expectedDailyRate,
    hourlyRate: expectedHourlyRate,
    rateBasis: 'Shutdown daily_wage rate_div_12: payable hours × daily rate ÷ 12',
    expectedBasicBeforeStatutory: expectedBasic,
    expectedSocialSecurity: 0,
    expectedIncomeTax: 0,
    expectedNetBeforeAdvance: expectedBasic,
    outstandingJuneSchedule: Number(state.unpaidDueInJune),
    wholeInstalmentExpected: targetAmount <= expectedBasic ? targetAmount : 0,
    expectedOutstandingAfterRecovery: targetAmount <= expectedBasic ? 0 : targetAmount,
  },
  ownership: {
    eligibleJuneCycleCount: state.eligibleJuneCycles.length,
    equalStartPairCount: state.equalStartPairCount,
    expectedOwner: state.eligibleJuneCycles.length === 0 ? 'June monthly payment run' : 'earliest eligible June cycle; lower cycle ID on equal-start tie',
  },
}
saveJson(config, 'g88-june-oracle.json', { database, alias: ALIAS, facts: state, oracle, result: pass ? 'PASS' : 'FAILED' })
if (!pass) throw new Error('The independent June net-cap or cycle-ownership preflight did not match the S002 fixture.')
process.stdout.write(`PASS G-88 June oracle: ${payableHours} hours × JOD ${expectedHourlyRate}/hour = JOD ${expectedBasic}; one JOD ${targetAmount} instalment is due; eligible June cycles=${state.eligibleJuneCycles.length}.\n`)

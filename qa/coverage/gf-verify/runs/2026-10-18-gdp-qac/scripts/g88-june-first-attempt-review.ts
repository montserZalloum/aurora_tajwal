import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import {
  ALIAS,
  TARGET_ADVANCE_VOUCHER,
  readback,
  saveJson,
} from './g88-support.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdpc_g88_june_carry'
if (config.expectedDb !== database) throw new Error('The first-attempt review only reads the original G-88 June clone.')

const state = readback(config, `WITH target AS (
    SELECT a.id AS advance_id,ai.sequence AS installment_sequence,ai.amount,ai.due_period,
      ai.posted_payslip_line_id,ai.allocation_payroll_run_id,ai.allocation_period_ref,
      ai.allocation_pay_cycle_id,p.id AS person_id
    FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id
    WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}' AND ai.cancelled_at IS NULL
  ), selected AS (
    SELECT r.* FROM payroll_run r
    JOIN accounting_period ap ON ap.id=r.accounting_period_id AND ap.year_month='2026-06'
    JOIN payslip s ON s.payroll_run_id=r.id JOIN target t ON t.person_id=s.person_id
    ORDER BY r.started_at DESC LIMIT 1
  )
  SELECT json_build_object(
    'database',current_database(),'alias','${ALIAS}',
    'run',(SELECT json_build_object('sequence',sequence,'status',status,'frozen',frozen,
      'payslipCount',(SELECT count(*) FROM payslip WHERE payroll_run_id=selected.id),
      'targetPayslipCount',(SELECT count(*) FROM payslip s JOIN target t ON t.person_id=s.person_id WHERE s.payroll_run_id=selected.id)) FROM selected),
    'target',(SELECT json_build_object('amount',amount::text,'duePeriod',due_period,
      'posted',posted_payslip_line_id IS NOT NULL,
      'ownerSequence',(SELECT sequence FROM payroll_run WHERE id=allocation_payroll_run_id),
      'ownerPeriod',allocation_period_ref,'ownerCycleIsNull',allocation_pay_cycle_id IS NULL,
      'targetLines',(SELECT count(*) FROM advance_instalment_allocation_event e
        JOIN payslip_line pl ON pl.id=e.payslip_line_id AND pl.line_type='advance_repayment'
        WHERE e.advance_id=target.advance_id AND e.sequence=target.installment_sequence
          AND e.payroll_run_id=(SELECT id FROM selected)),
      'targetLineAmount',(SELECT coalesce(sum(pl.amount),0)::text FROM advance_instalment_allocation_event e
        JOIN payslip_line pl ON pl.id=e.payslip_line_id AND pl.line_type='advance_repayment'
        WHERE e.advance_id=target.advance_id AND e.sequence=target.installment_sequence
          AND e.payroll_run_id=(SELECT id FROM selected))) FROM target),
    'payslip',(SELECT json_build_object('net',coalesce(sum(s.net),0)::text,
      'netBeforeAdvance',(coalesce(sum(s.net),0)+coalesce(sum((SELECT sum(pl.amount) FROM payslip_line pl
        WHERE pl.payslip_id=s.id AND pl.line_type='advance_repayment')),0))::text,
      'advanceRepaymentLineCount',coalesce(sum((SELECT count(*) FROM payslip_line pl
        WHERE pl.payslip_id=s.id AND pl.line_type='advance_repayment')),0))
      FROM selected r JOIN payslip s ON s.payroll_run_id=r.id JOIN target t ON t.person_id=s.person_id),
    'events',(SELECT coalesce(json_agg(json_build_object('type',e.event_type,'period',e.period_ref,
      'targetPeriod',e.target_period_ref,'amount',e.amount::text,'runSequence',r.sequence) ORDER BY e.occurred_at),'[]'::json)
      FROM target t JOIN advance_instalment_allocation_event e ON e.advance_id=t.advance_id AND e.sequence=t.installment_sequence
      LEFT JOIN payroll_run r ON r.id=e.payroll_run_id)
  )::text`, 'g88-june-initial-8h-readback')

const pass = Number(state.run.targetPayslipCount) === 1 && state.run.frozen === false
  && Number(state.payslip.netBeforeAdvance) === 293.3333
  && Number(state.target.amount) === 400 && state.target.duePeriod === '2026-07'
  && state.target.posted === false && Number(state.target.targetLines) === 0
saveJson(config, 'g88-june-primary-first-attempt.json', {
  database, alias: ALIAS,
  model: { attendanceHoursPerDay: 8, workDays: 22, rateSource: 'Shutdown daily_wage rate_div_12' },
  independentExpected: {
    hourlyRate: '20 / 12',
    netBeforeAdvance: '(22 * 8) * (20 / 12) = 293.3333',
    instalment: '400.0000',
    recoveryUnderPd394: '0.0000 because 400 > 293.3333',
    outstanding: '400.0000 carried from June into July',
  },
  readback: state,
  result: pass ? 'PASS_FOR_8H_ORACLE' : 'FAILED',
  classification: pass ? 'environment/setup' : 'uncertain',
  note: 'The first June attempt used 8-hour days: PD-394 correctly carried the JOD 400 beyond June. This setup shape could not prove recovery, so the final retry used 12-hour days to reach the independent JOD 440 net oracle.',
})
if (!pass) throw new Error('Initial 8-hour June readback did not match the independently recomputed Shutdown daily-rate cap.')
process.stdout.write('PASS G-88 initial 8-hour readback: the whole JOD 400 remains carried because the net cap is JOD 293.3333.\n')

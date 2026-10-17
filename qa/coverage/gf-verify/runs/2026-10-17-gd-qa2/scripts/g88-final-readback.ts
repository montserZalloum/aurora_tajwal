import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdv2_shut_g88_r3'
if (config.expectedDb !== database || config.apiPort !== 3752 || config.appPort !== 4952) throw new HarnessError('CONFIGURATION', 'G-88 readback requires the guarded QA2 stack.')
const sql = `WITH targets AS (
  SELECT CASE a.voucher_no WHEN 'QA-GFVC-G88-CYCLE-S002' THEN 'S002' ELSE 'S014' END alias,
    a.id advance_id,ai.sequence,ai.amount,ai.due_period,ai.posted_payslip_line_id,
    ai.allocation_payroll_run_id,ai.allocation_period_ref,ai.allocation_pay_cycle_id,p.id person_id
  FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id
  WHERE a.voucher_no IN ('QA-GFVC-G88-CYCLE-S002','QA-SHUT0405-ADV-S014') AND ai.due_period='2026-05'
), recovered AS (
  SELECT t.alias,count(*) FILTER (WHERE e.event_type='recovered') recovered_events,
    count(*) FILTER (WHERE e.event_type='recovered' AND e.pay_cycle_id IS NOT NULL) cycle_recoveries,
    count(*) FILTER (WHERE e.event_type='recovered' AND e.pay_cycle_id IS NULL) monthly_recoveries,
    coalesce(json_agg(json_build_object('event',e.event_type,'run',e.payroll_run_id,'sequence',r.sequence,
      'cycle',e.pay_cycle_id,'period',e.period_ref,'amount',e.amount::text) ORDER BY e.occurred_at)
      FILTER (WHERE e.id IS NOT NULL),'[]'::json) events
  FROM targets t LEFT JOIN advance_instalment_allocation_event e ON e.advance_id=t.advance_id AND e.sequence=t.sequence
  LEFT JOIN payroll_run r ON r.id=e.payroll_run_id GROUP BY t.alias
), owner_lines AS (
  SELECT t.alias,coalesce(json_agg(json_build_object('run',r.id,'sequence',r.sequence,'cycle',r.pay_cycle_id,
    'lineAmount',pl.amount::text) ORDER BY r.sequence) FILTER (WHERE pl.id IS NOT NULL),'[]'::json) lines
  FROM targets t LEFT JOIN payslip_line pl ON pl.id=t.posted_payslip_line_id LEFT JOIN payslip s ON s.id=pl.payslip_id
  LEFT JOIN payroll_run r ON r.id=s.payroll_run_id GROUP BY t.alias
)
SELECT json_build_object('database',current_database(),'cycle',json_build_object('id','01M4ZPK1FYCNXTTF8GR5YWX4G0','start','2026-04-13','end','2026-05-17'),
  'S002',(SELECT json_build_object('amount',t.amount::text,'postedLineId',t.posted_payslip_line_id,'ownerRun',t.allocation_payroll_run_id,
    'ownerCycle',t.allocation_pay_cycle_id,'recovered',r.recovered_events,'cycleRecovered',r.cycle_recoveries,
    'monthlyRecovered',r.monthly_recoveries,'events',r.events,'ownerLines',l.lines) FROM targets t JOIN recovered r USING(alias) JOIN owner_lines l USING(alias) WHERE t.alias='S002'),
  'S014',(SELECT json_build_object('amount',t.amount::text,'postedLineId',t.posted_payslip_line_id,'ownerRun',t.allocation_payroll_run_id,
    'ownerCycle',t.allocation_pay_cycle_id,'recovered',r.recovered_events,'cycleRecovered',r.cycle_recoveries,
    'monthlyRecovered',r.monthly_recoveries,'events',r.events,'ownerLines',l.lines) FROM targets t JOIN recovered r USING(alias) JOIN owner_lines l USING(alias) WHERE t.alias='S014'),
  's002MayMonthlyAdvanceLines',(SELECT count(*) FROM targets t JOIN payslip s ON s.person_id=t.person_id JOIN payroll_run pr ON pr.id=s.payroll_run_id AND pr.pay_cycle_id IS NULL JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN payslip_line pl ON pl.payslip_id=s.id AND pl.line_type='advance_repayment' WHERE t.alias='S002' AND ap.year_month='2026-05'),
  'overrideRows',(SELECT count(*) FROM override))::text`
const result = JSON.parse(readonlyQuery(sql, { name: 'g88-final-allocation-readback', config }).result.trim())
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data', 'g88-final-allocation-readback.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result)}\n`)

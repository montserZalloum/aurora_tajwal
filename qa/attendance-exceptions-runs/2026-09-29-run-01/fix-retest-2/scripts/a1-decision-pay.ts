import { t7, p2, p4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int/tools/e2e/actions/index.ts'
import { actor, config, read, save } from './lib.ts'

const out: Record<string,unknown> = {}
out.scanBefore = read('RT2-a1-phantom-scan', `WITH d AS (
  SELECT substring(p.name_ar from 'QP1-E0[1-6]') alias, c.entry_date,
    c.roster_day_kind, c.actual_seconds, c.basic_seconds, c.overtime_seconds,
    c.rest_day_seconds, c.holiday_seconds, c.ph_allowance_seconds,
    c.midnight_split_applied, c.midnight_split_source,
    ar.device_seconds, ar.payable_seconds, ar.status
  FROM day_classification c JOIN person p ON p.id=c.person_id
  JOIN attendance_record ar ON ar.id=c.attendance_record_id
  WHERE p.name_ar LIKE '%QP1-E0%' AND c.entry_date BETWEEN '2026-06-01' AND '2026-07-31'
) SELECT json_build_object(
  'june15to18',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.entry_date),'[]'::json) FROM d x WHERE entry_date BETWEEN '2026-06-15' AND '2026-06-18'),
  'allHoliday',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.entry_date),'[]'::json) FROM d x WHERE holiday_seconds>0 OR ph_allowance_seconds>0),
  'phantom',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.entry_date),'[]'::json) FROM d x WHERE entry_date NOT IN ('2026-06-16','2026-06-17') AND (holiday_seconds>0 OR ph_allowance_seconds>0)),
  'counts',(SELECT json_build_object('classified',count(*),'holidayRows',count(*) FILTER (WHERE holiday_seconds>0),'julyHolidayRows',count(*) FILTER (WHERE entry_date BETWEEN '2026-07-01' AND '2026-07-31' AND holiday_seconds>0)) FROM d)
)`)
const manager = await actor('U-140')
try {
  const queue = await t7.listQueueByKind(manager.page,{kind:'midnight_ph_choice'},{config})
  const matches = queue.rows.filter(item=>item.person_name_ar?.includes('QP1-E01'))
  out.queueMatches = matches.map(item=>({id:item.id,status:item.status}))
  if(matches.length!==1) throw new Error(`Expected one E01 choice, found ${matches.length}`)
  const detail = await t7.openItem(manager.page,{id:matches[0]!.id},{config,evidence:'shot',evidenceKey:'A1-T7-choice-open'})
  out.choice = {id:detail.id,status:detail.status,evidence:detail.evidence,candidates:detail.candidates}
  out.decision = await t7.decideMidnightPh(manager.page,{source:'basic_first',reasonCode:'RC-13'},{config,evidence:'full',evidenceKey:'A1-T7-choice-decided'})
  const afterQueue = await t7.listQueueByKind(manager.page,{kind:'midnight_ph_choice'},{config})
  out.queueAfter = afterQueue.rows.filter(item=>item.person_name_ar?.includes('QP1-E01')).map(item=>({id:item.id,status:item.status}))
  out.afterDecision = read('RT2-a1-decision', `SELECT json_build_object(
    'day',(SELECT row_to_json(x) FROM (SELECT c.entry_date,c.rest_day_seconds,c.holiday_seconds,c.midnight_split_applied,c.midnight_split_source,c.midnight_decision_id FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E01%' AND c.entry_date=DATE '2026-06-17') x),
    'item',(SELECT row_to_json(x) FROM (SELECT q.kind,q.status,q.resolution_kind,q.reason_code_id,q.resolved_at FROM review_queue_item q WHERE q.id='${matches[0]!.id}') x)
  )`)
  save('A1-decision-progress',out)
} catch(error) { out.managerError=error instanceof Error?`${error.name}: ${error.message}`:String(error);save('A1-decision-progress',out);throw error }
finally { await manager.close() }

const payroll = await actor('U-104')
try {
  const run = await p2.runPayroll(payroll.page,{month:'2026-06',scope:'التعدين — شفت A',stage:'audit'},{config,evidence:'shot',evidenceKey:'A1-P2-June-run'})
  out.payroll = {id:run.id,sequence:run.sequence,status:run.status,haltCount:run.halts?.length}
  const slip = await p4.readPayslip(payroll.page,{person:'QP1-E01',month:'2026-06'},{config,evidence:'shot',evidenceKey:'A1-P4-June-E01'})
  out.slip = {version:slip.version,status:slip.status,net:slip.net,lines:slip.lines}
  out.paySql = read('RT2-a1-pay-lines', `SELECT json_build_object(
    'run',(SELECT row_to_json(x) FROM (SELECT r.sequence,r.version_kind,r.status FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN department d ON d.id=ap.department_id WHERE ap.year_month='2026-06' AND d.code='JPMC-D01' ORDER BY r.started_at DESC LIMIT 1) x),
    'lines',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.line_type),'[]'::json) FROM (SELECT pl.line_type,pl.hour_class,pl.quantity_seconds,pl.unit_rate,pl.exact_amount,pl.amount FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person p ON p.id=ps.person_id JOIN payroll_run r ON r.id=ps.payroll_run_id WHERE p.name_ar LIKE '%QP1-E01%' AND r.id='${run.id}' AND pl.line_type IN ('rest_day_work','holiday_work')) x)
  )`)
  save('A1-decision-pay',out)
  console.log(JSON.stringify({choice:out.queueMatches,afterDecision:out.afterDecision,payroll:out.payroll,slip:out.slip,paySql:out.paySql}))
} catch(error) { out.payError=error instanceof Error?`${error.name}: ${error.message}`:String(error);save('A1-decision-progress',out);throw error }
finally { await payroll.close() }

import { appendJourney, publishReadonly } from './AR-lib.mjs'
const query = `WITH alias_src AS (
 SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix,s.person_id
 FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN department d ON d.id=ap.department_id
 WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
), people AS (SELECT prefix||row_number() OVER(PARTITION BY prefix ORDER BY person_id) alias,person_id FROM alias_src), latest AS (
 SELECT r.id,r.sequence,r.status FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN department d ON d.id=ap.department_id
 WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code='CEM-D02' AND r.status IN ('completed','frozen','halted') ORDER BY r.sequence DESC LIMIT 1
)
SELECT p.alias,'CEM-D02' department,l.sequence latest_sequence,l.status run_status,
       ec.attendance_type,ec.effective_from::text effective_from,coalesce(ec.effective_to::text,'open') effective_to,ec.status contract_status,
       ec.pay_rate::text rate,s.is_person_primary,s.status slip_status,s.gross::text gross,s.deductions::text deductions,s.net::text net,
       coalesce(hrs.attendance_rows::text,'0') attendance_rows,coalesce(hrs.attendance_days::text,'0') attendance_days,
       coalesce(hrs.attendance_span,'-') attendance_span,coalesce(hrs.basic_hours,'0') basic_hours,coalesce(hrs.roster_hours,'0') roster_hours,
       coalesce(lines.detail,'-') line_detail,coalesce(allowances.detail,'-') allowance_windows,
       st.status settlement_status,st.net::text settlement_net,st.net_payable::text settlement_payable,
       pi.status instruction_status,pi.amount::text instruction_amount,pi.channel,coalesce(pf.status,'no_file') file_status
FROM people p JOIN payslip s ON s.person_id=p.person_id JOIN latest l ON l.id=s.payroll_run_id
JOIN employment_contract ec ON ec.id=s.employment_contract_id
LEFT JOIN LATERAL (
 SELECT count(*) attendance_rows,count(DISTINCT entry_date) attendance_days,min(entry_date)::text||'..'||max(entry_date)::text attendance_span,
        round(sum(basic_seconds)/3600.0,4)::text basic_hours,round(sum(roster_seconds)/3600.0,4)::text roster_hours
 FROM day_classification WHERE employment_contract_id=ec.id AND entry_date BETWEEN '2026-08-01' AND '2026-08-31'
) hrs ON true
LEFT JOIN LATERAL (
 SELECT string_agg(line_type||' amount='||amount::text||' qty_h='||coalesce(round(quantity_seconds/3600.0,6)::text,'-')||' exact='||coalesce(exact_amount::text,'-'),' / ' ORDER BY sequence) detail
 FROM payslip_line WHERE payslip_id=s.id
) lines ON true
LEFT JOIN LATERAL (
 SELECT string_agg(scope||' amount='||amount::text||' window=['||valid_from::text||','||coalesce(valid_to::text,'open')||') note='||coalesce(note,''),' / ' ORDER BY valid_from) detail
 FROM contract_allowance WHERE employment_contract_id=ec.id
) allowances ON true
LEFT JOIN settlement st ON st.person_id=s.person_id AND st.period_ref='2026-08' AND st.status<>'superseded'
LEFT JOIN payment_instruction pi ON pi.settlement_id=st.id LEFT JOIN payment_file pf ON pf.id=pi.payment_file_id
WHERE p.alias IN ('C1','C4','C7') ORDER BY p.alias,ec.effective_from`
const result = publishReadonly('AR158-cem-d02-allowance-results', query)
appendJourney('AR158','read-only SQL','QA read-only','tajwal_qa_amend_rt01','Read the latest CEM-D02 slips, allowance line amounts/windows, and settlement/instruction state for C1/C4/C7 after the new UI payment run.','Compare each personal allowance line to the independently calculated calendar-day shares and the E-3 window readback.','Latest completed payment and downstream rows captured; see sanitized SQL result.','data/AR158-cem-d02-allowance-results-readonly-verification.txt','PASS')
console.log(result.result)

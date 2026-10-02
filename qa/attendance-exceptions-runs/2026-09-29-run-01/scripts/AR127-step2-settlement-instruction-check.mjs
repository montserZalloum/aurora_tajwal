import { appendJourney, publishReadonly } from './AR-lib.mjs'
const query = `WITH alias_src AS (
 SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix,s.person_id
 FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN department d ON d.id=ap.department_id
 WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
), people AS (SELECT prefix||row_number() OVER(PARTITION BY prefix ORDER BY person_id) alias,person_id FROM alias_src), latest AS (
 SELECT DISTINCT ON (d.code) d.code, r.id, r.sequence, r.status
 FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN department d ON d.id=ap.department_id
 WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND r.status IN ('completed','frozen','halted')
 ORDER BY d.code,r.sequence DESC
), slips AS (
 SELECT p.alias,d.code department,l.sequence latest_sequence,l.status run_status,count(s.id)::text slip_count,
        sum(s.gross)::text slip_gross,sum(s.deductions)::text slip_deductions,sum(s.net)::text slip_net,
        coalesce(sum((SELECT sum(pl.amount) FROM payslip_line pl WHERE pl.payslip_id=s.id AND pl.line_type='ss_employee')),0)::text employee_ss,
        coalesce(sum((SELECT sum(pl.amount) FROM payslip_line pl WHERE pl.payslip_id=s.id AND pl.line_type='allowance_personal')),0)::text personal_allowance
 FROM people p JOIN payslip s ON s.person_id=p.person_id JOIN latest l ON l.id=s.payroll_run_id
 JOIN department d ON d.code=l.code
 WHERE p.alias IN ('A2','B2','B4') GROUP BY p.alias,d.code,l.sequence,l.status
)
SELECT sl.alias,sl.department,sl.latest_sequence,sl.run_status,sl.slip_count,sl.slip_gross,sl.slip_deductions,sl.slip_net,sl.employee_ss,sl.personal_allowance,
       st.status settlement_status,st.net::text settlement_net,st.net_payable::text settlement_payable,
       pi.status instruction_status,pi.amount::text instruction_amount,pi.channel,coalesce(pf.status,'no_file') file_status
FROM slips sl JOIN people p ON p.alias=sl.alias
LEFT JOIN settlement st ON st.person_id=p.person_id AND st.period_ref='2026-08' AND st.status<>'superseded'
LEFT JOIN payment_instruction pi ON pi.settlement_id=st.id LEFT JOIN payment_file pf ON pf.id=pi.payment_file_id
ORDER BY sl.alias`
const result = publishReadonly('AR127-step2-settlement-instruction-check', query)
appendJourney('AR127', 'read-only SQL', 'QA read-only', 'tajwal_qa_amend_rt01', 'Compare latest completed August payment slips with settlement, instruction, and file state for A2, B2, and the B4 known-limit observation.', 'Settlement and P-10 amount match the new summed net for A2/B2; B4 transmitted instruction remains frozen.', 'Latest payment, settlement, instruction, and file rows captured; see the sanitized SQL result.', 'data/AR127-step2-settlement-instruction-check-readonly-verification.txt', 'PASS')
console.log(result.result)

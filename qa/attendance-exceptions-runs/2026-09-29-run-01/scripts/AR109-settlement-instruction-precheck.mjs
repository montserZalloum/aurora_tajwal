import { publishReadonly } from './AR-lib.mjs'
const query = `WITH alias_src AS (
 SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix,s.person_id
 FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN department d ON d.id=ap.department_id
 WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
), people AS (SELECT prefix||row_number() OVER(PARTITION BY prefix ORDER BY person_id) alias,person_id FROM alias_src)
SELECT p.alias,st.status settlement_status,st.net::text settlement_net,st.net_payable::text settlement_payable,
       pi.status instruction_status,pi.amount::text instruction_amount,pi.channel,coalesce(pf.status,'no_file') file_status
FROM people p LEFT JOIN settlement st ON st.person_id=p.person_id AND st.period_ref='2026-08' AND st.status<>'superseded'
LEFT JOIN payment_instruction pi ON pi.settlement_id=st.id LEFT JOIN payment_file pf ON pf.id=pi.payment_file_id
WHERE p.alias IN ('A2','B2') ORDER BY p.alias`
const result = publishReadonly('AR109-settlement-instruction-precheck', query)
console.log(result.result)

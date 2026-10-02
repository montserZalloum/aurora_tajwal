import { privateReadonly } from './AR-lib.mjs'
const query = `WITH alias_src AS (
 SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix,s.person_id
 FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN department d ON d.id=ap.department_id
 WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
), people AS (SELECT prefix||row_number() OVER(PARTITION BY prefix ORDER BY person_id) alias,person_id FROM alias_src), b2 AS (
 SELECT ec.id contract_id,ec.person_id FROM people p JOIN employment_contract ec ON ec.person_id=p.person_id JOIN department d ON d.id=ec.department_id WHERE p.alias='B2' AND d.code='CEM-D03'
)
SELECT 'face' category, rp.face detail, count(*)::text value FROM b2 JOIN rostering_projection rp ON rp.employment_contract_id=b2.contract_id AND rp.period='2026-08' GROUP BY rp.face
UNION ALL
SELECT 'classification', 'all rows', count(*)::text FROM b2 JOIN day_classification dc ON dc.employment_contract_id=b2.contract_id WHERE dc.entry_date BETWEEN '2026-08-01' AND '2026-08-31'
UNION ALL
SELECT 'classification', 'qualified', count(*)::text FROM b2 JOIN day_classification dc ON dc.employment_contract_id=b2.contract_id WHERE dc.entry_date BETWEEN '2026-08-01' AND '2026-08-31' AND dc.qualifies_as_worked_day
UNION ALL
SELECT 'classification', 'basic positive', count(*)::text FROM b2 JOIN day_classification dc ON dc.employment_contract_id=b2.contract_id WHERE dc.entry_date BETWEEN '2026-08-01' AND '2026-08-31' AND dc.basic_seconds>0`
console.log(privateReadonly(query))

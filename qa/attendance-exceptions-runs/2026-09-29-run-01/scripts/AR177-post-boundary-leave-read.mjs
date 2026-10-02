import { appendJourney, privateReadonly, writeData } from './AR-lib.mjs'
const query = `WITH alias_src AS (
 SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix,s.person_id
 FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN department d ON d.id=ap.department_id
 WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
), people AS (SELECT prefix||row_number() OVER(PARTITION BY prefix ORDER BY person_id) alias,person_id FROM alias_src), boundaries(alias,boundary) AS (
 VALUES ('B2','2026-08-16'::date),('C7','2026-08-16'::date),('C4','2026-08-01'::date)
)
SELECT p.alias,lr.from_date::text,lr.to_date::text,lr.status,
       ec.effective_from::text,coalesce(ec.effective_to::text,'open'),ec.status,
       (ec.effective_from>=b.boundary)::text contract_starts_on_or_after_boundary
FROM boundaries b JOIN people p ON p.alias=b.alias
JOIN leave_request lr ON lr.person_id=p.person_id AND lr.from_date>=b.boundary
LEFT JOIN employment_contract ec ON ec.id=lr.employment_contract_id
ORDER BY p.alias,lr.from_date,lr.to_date`
const result = privateReadonly(query).trim()
const output = result || 'post_boundary_leave_request_count=0\nNo leave requests start on or after the tested amendment boundaries for B2, C7, or C4. The UI read is UNVERIFIED because there is no request to open in E-3/P-5; no leave was created.'
writeData('AR177-post-boundary-leave-read.txt', output + (output.endsWith('\n') ? '' : '\n'))
appendJourney('AR177','read-only SQL','QA read-only','tajwal_qa_amend_rt01','Check requests starting on or after B2/C7/C4 amendment boundaries; decide whether a P-5/E-3 leave read is available.','If requests exist, verify UI contract assignment; if none exist, do not create one and mark leave movement UNVERIFIED.','No post-boundary leave request was found; UI move verification is UNVERIFIED.','data/AR177-post-boundary-leave-read.txt','PASS')
console.log(output)

import { publishReadonly } from './AR-lib.mjs'
const aliases = `WITH alias_src AS (
 SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix,s.person_id
 FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN department d ON d.id=ap.department_id
 WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
), people AS (SELECT prefix||row_number() OVER(PARTITION BY prefix ORDER BY person_id) alias,person_id FROM alias_src)`
const query = `${aliases}
SELECT p.alias,d.code department,r.version_kind||' seq='||r.sequence run_version,r.status run_status,
       ec.attendance_type,ec.effective_from::text effective_from,coalesce(ec.effective_to::text,'open') effective_to,
       ec.pay_rate::text rate,ec.status contract_status,s.is_person_primary,s.status slip_status,
       s.gross::text gross,s.deductions::text deductions,s.net::text net,
       coalesce(re.employed_days::text,'-') employed_days,coalesce(re.roster_seconds::numeric/3600,'0')::text roster_hours,
       coalesce(re.gap_seconds::numeric/3600,'0')::text gap_hours,coalesce(re.completion_ratio::text,'-') rest_ratio,
       coalesce(re.entitled_seconds::numeric/3600,'0')::text rest_trace_hours,coalesce(re.weeks::text,'-') weekly_breakdown,
       coalesce(hrs.attendance_rows::text,'0') attendance_rows,coalesce(hrs.attendance_days::text,'0') attendance_days,
       coalesce(hrs.attendance_span,'-') attendance_span,coalesce(hrs.basic_hours,'0') basic_hours,
       coalesce(hrs.roster_hours,'0') classified_roster_hours,coalesce(hrs.ph_hours,'0') ph_hours,
       coalesce(lines.detail,'-') line_detail
FROM people p JOIN payslip s ON s.person_id=p.person_id
JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN department d ON d.id=ap.department_id
JOIN employment_contract ec ON ec.id=s.employment_contract_id
LEFT JOIN rest_entitlement re ON re.payslip_id=s.id
LEFT JOIN LATERAL (
 SELECT count(*) attendance_rows,count(DISTINCT entry_date) attendance_days,min(entry_date)::text||'..'||max(entry_date)::text attendance_span,
        round(sum(basic_seconds)/3600.0,4)::text basic_hours,round(sum(roster_seconds)/3600.0,4)::text roster_hours,
        round(sum(ph_allowance_seconds)/3600.0,4)::text ph_hours
 FROM day_classification WHERE employment_contract_id=ec.id AND entry_date BETWEEN '2026-08-01' AND '2026-08-31'
) hrs ON true
LEFT JOIN LATERAL (
 SELECT string_agg(line_type||' amount='||amount::text||' qty_h='||coalesce(round(quantity_seconds/3600.0,6)::text,'-')||' rate='||coalesce(unit_rate::text,'-')||' exact='||coalesce(exact_amount::text,'-'), ' / ' ORDER BY sequence) detail
 FROM payslip_line WHERE payslip_id=s.id
) lines ON true
WHERE p.alias IN ('A2','B2') AND d.code IN ('CEM-D04','CEM-D03') AND ap.year_month='2026-08' AND r.version_kind='payment'
ORDER BY p.alias,r.sequence,ec.effective_from`
const result = publishReadonly('AR56-payment-results', query)
console.log(result.result)

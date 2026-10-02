import { publishReadonly } from './AR-lib.mjs'

const query = `WITH alias_src AS (
  SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix,
         s.person_id
  FROM payslip s
  JOIN payroll_run r ON r.id=s.payroll_run_id
  JOIN accounting_period ap ON ap.id=r.accounting_period_id
  JOIN department d ON d.id=ap.department_id
  WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
), people AS (
  SELECT prefix||row_number() OVER (PARTITION BY prefix ORDER BY person_id) alias, prefix, person_id
  FROM alias_src
), latest_run AS (
  SELECT DISTINCT ON (ap.department_id) ap.department_id, r.id, r.sequence, r.status
  FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
  JOIN department d ON d.id=ap.department_id
  WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND r.status='completed'
    AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
  ORDER BY ap.department_id, r.sequence DESC
)
SELECT p.alias, d.code department, lr.sequence latest_completed_payment_seq,
       ec.attendance_type, ec.pay_rate_kind, ec.pay_rate::text rate,
       ec.effective_from::text eff_from, coalesce(ec.effective_to::text,'open') eff_to,
       ec.status, ec.is_primary,
       coalesce(ar.n,0) attendance_rows, coalesce(ar.days,0) attendance_days,
       coalesce(ar.span,'-') attendance_span, coalesce(ar.payable_h,'0') payable_hours,
       coalesce(dc.basic_h,'0') basic_hours, coalesce(dc.roster_h,'0') pattern_hours,
       coalesce(dc.ph_allowance_h,'0') ph_allowance_hours,
       coalesce(dc.rest_day_h,'0') rest_day_hours,
       coalesce(ca.windows,'-') allowance_windows,
       coalesce(sl.slips,'-') latest_slips,
       coalesce(st.net_payable::text,'-') settlement_payable,
       coalesce(st.status,'-') settlement_status,
       coalesce(pi.amount::text,'-') instruction_amount,
       coalesce(pi.status,'-') instruction_status,
       coalesce(pi.channel,'-') instruction_channel,
       coalesce(pf.status,'no_file') file_status,
       coalesce((pf.transmitted_at IS NOT NULL)::text,'false') file_transmitted
FROM people p
JOIN person pe ON pe.id=p.person_id
LEFT JOIN employment_contract ec ON ec.person_id=pe.id
LEFT JOIN department d ON d.id=ec.department_id
LEFT JOIN latest_run lr ON lr.department_id=ec.department_id
LEFT JOIN LATERAL (
  SELECT count(*) n, count(DISTINCT entry_date) days,
         min(entry_date)::text||'..'||max(entry_date)::text span,
         round(sum(payable_seconds)/3600.0,4)::text payable_h
  FROM attendance_record WHERE employment_contract_id=ec.id AND entry_date BETWEEN '2026-08-01' AND '2026-08-31'
) ar ON true
LEFT JOIN LATERAL (
  SELECT round(sum(basic_seconds)/3600.0,4)::text basic_h,
         round(sum(roster_seconds)/3600.0,4)::text roster_h,
         round(sum(ph_allowance_seconds)/3600.0,4)::text ph_allowance_h,
         round(sum(rest_day_seconds)/3600.0,4)::text rest_day_h
  FROM day_classification WHERE employment_contract_id=ec.id AND entry_date BETWEEN '2026-08-01' AND '2026-08-31'
) dc ON true
LEFT JOIN LATERAL (
  SELECT string_agg(scope||':'||amount::text||'['||valid_from::text||'..'||coalesce(valid_to::text,'open')||']', ', ' ORDER BY valid_from) windows
  FROM contract_allowance WHERE employment_contract_id=ec.id
) ca ON true
LEFT JOIN LATERAL (
  SELECT string_agg(ec2.effective_from::text||'/'||s.status||' gross='||s.gross::text||' deductions='||s.deductions::text||' net='||s.net::text||' {'||coalesce(lines.v,'')||'}', ', ' ORDER BY ec2.effective_from) slips
  FROM payslip s JOIN employment_contract ec2 ON ec2.id=s.employment_contract_id
  JOIN latest_run l ON l.id=s.payroll_run_id
  LEFT JOIN LATERAL (SELECT string_agg(line_type||':'||amount::text||' q='||coalesce(quantity_seconds::text,'-')||' rate='||coalesce(unit_rate::text,'-'), ', ' ORDER BY sequence) v FROM payslip_line WHERE payslip_id=s.id) lines ON true
  WHERE s.person_id=pe.id
) sl ON true
LEFT JOIN LATERAL (
  SELECT net_payable, status, id FROM settlement
  WHERE person_id=pe.id AND period_ref='2026-08' AND status<>'superseded'
  ORDER BY settled_at DESC NULLS LAST, id DESC LIMIT 1
) st ON true
LEFT JOIN payment_instruction pi ON pi.settlement_id=st.id
LEFT JOIN payment_file pf ON pf.id=pi.payment_file_id
WHERE p.alias ~ '^[ABC](1[0-2]|[1-9])$'
ORDER BY p.alias, ec.effective_from`
const result = publishReadonly('AR04-candidate-baseline', query)
console.log(result.result)

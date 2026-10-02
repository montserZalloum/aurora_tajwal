import { publishReadonly } from './AR-lib.mjs'

const query = `WITH alias_src AS (
  SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix, s.person_id
  FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id
  JOIN department d ON d.id=ap.department_id
  WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
), people AS (
  SELECT prefix||row_number() OVER (PARTITION BY prefix ORDER BY person_id) alias, person_id FROM alias_src
)
SELECT p.alias, r.sequence, ec.pay_rate::text rate, ec.effective_from::text eff_from, coalesce(ec.effective_to::text,'open') eff_to,
       re.employed_days, re.calendar_days, re.roster_seconds/3600.0 roster_hours,
       re.nominal_day_seconds/3600.0 nominal_day_hours, re.gap_seconds/3600.0 gap_hours,
       re.proration_kind, re.completion_ratio::text completion_ratio, re.entitled_seconds/3600.0 entitled_hours,
       re.min_qualifying_days, re.weeks::text weekly_breakdown, re.unclamped_gap_seconds/3600.0 unclamped_gap_hours,
       s.gross::text gross, s.deductions::text deductions, s.net::text net, s.status slip_status,
       lines.v line_detail,
       rp.required_seconds/3600.0 required_hours, rp.roster_seconds/3600.0 projection_roster_hours, rp.employed_days projection_employed_days,
       rp.breakdown::text projection_breakdown,
       patterns.v pattern_assignments,
       rules.v pay_rule_config
FROM people p
JOIN payslip s ON s.person_id=p.person_id
JOIN payroll_run r ON r.id=s.payroll_run_id
JOIN accounting_period ap ON ap.id=r.accounting_period_id
JOIN employment_contract ec ON ec.id=s.employment_contract_id
LEFT JOIN rest_entitlement re ON re.payslip_id=s.id
LEFT JOIN rostering_projection rp ON rp.employment_contract_id=ec.id AND rp.period='2026-08'
LEFT JOIN LATERAL (
 SELECT string_agg(line_type||':amount='||amount::text||',qty_h='||coalesce(round(quantity_seconds/3600.0,6)::text,'-')||',unit_rate='||coalesce(unit_rate::text,'-')||',exact='||coalesce(exact_amount::text,'-'), ' / ' ORDER BY sequence) v
 FROM payslip_line WHERE payslip_id=s.id
) lines ON true
LEFT JOIN LATERAL (
 SELECT string_agg(rp.code||'['||pa.valid_from::text||'..'||coalesce(pa.valid_to::text,'open')||']pattern='||rp.period_kind||':'||rp.period_start::text||'..'||rp.period_end::text, ' / ' ORDER BY pa.valid_from) v
 FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
 WHERE pa.employment_contract_id=ec.id
) patterns ON true
LEFT JOIN LATERAL (
 SELECT string_agg(rs.name||'/'||ru.kind||'/'||ru.template_id||'/'||ru.parameters::text, ' / ' ORDER BY ru.kind) v
 FROM rule_set rs JOIN rule ru ON ru.rule_set_id=rs.id
 WHERE rs.id=r.rule_snapshot_id AND ru.kind IN ('pay_model','rest_proration','holiday_allowance','allowance_proration','ss_policy','ss_allocation')
) rules ON true
WHERE p.alias='B2' AND r.version_kind='payment' AND ap.year_month='2026-08'
ORDER BY r.sequence, ec.effective_from`

const result = publishReadonly('AR48-b2-baseline-inputs', query)
console.log(result.result)

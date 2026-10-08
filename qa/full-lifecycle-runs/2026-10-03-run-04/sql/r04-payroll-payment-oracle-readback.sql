\pset pager off
\pset null '(null)'
\echo 'Payment run and one payslip per cohort employee'
SELECT pr.id AS run_id, pr.version_kind, pr.sequence, pr.status, pr.halt_reasons,
       p.name_ar AS employee_alias, ps.status AS payslip_status,
       ps.gross::numeric(18,4) AS gross_jod,
       COALESCE(SUM(pl.amount) FILTER (WHERE pl.line_type='basic'),0)::numeric(18,4) AS basic_jod,
       COALESCE(SUM(pl.amount) FILTER (WHERE pl.line_type='rest_day_work'),0)::numeric(18,4) AS rest_day_jod,
       COALESCE(SUM(pl.amount) FILTER (WHERE pl.line_type='holiday_work'),0)::numeric(18,4) AS holiday_work_jod,
       COALESCE(SUM(pl.amount) FILTER (WHERE pl.line_type='holiday_allowance'),0)::numeric(18,4) AS holiday_allowance_jod,
       COALESCE(SUM(pl.amount) FILTER (WHERE pl.line_type='overtime'),0)::numeric(18,4) AS overtime_premium_jod,
       COALESCE(SUM(pl.amount) FILTER (WHERE pl.line_type='ss_employee'),0)::numeric(18,4) AS employee_ss_jod,
       (ps.gross-COALESCE(SUM(pl.amount) FILTER (WHERE pl.line_type='ss_employee'),0))::numeric(18,4) AS net_before_tax_jod,
       COALESCE(SUM(pl.amount) FILTER (WHERE pl.line_type='income_tax'),0)::numeric(18,4) AS seeded_income_tax_jod,
       ps.net::numeric(18,4) AS net_after_seeded_tax_jod
FROM payroll_run pr
JOIN payslip ps ON ps.payroll_run_id=pr.id
JOIN person p ON p.id=ps.person_id
LEFT JOIN payslip_line pl ON pl.payslip_id=ps.id
WHERE pr.id='01M42RA5E3J223DVCKCT1A5221'
GROUP BY pr.id,pr.version_kind,pr.sequence,pr.status,pr.halt_reasons,p.name_ar,ps.status,ps.gross,ps.net
ORDER BY p.name_ar;
\echo 'Per-line details'
SELECT p.name_ar AS employee_alias, pl.line_type, pl.hour_class,
       pl.quantity_seconds, pl.amount::numeric(18,4) AS amount_jod, pl.payable
FROM payslip ps
JOIN person p ON p.id=ps.person_id
JOIN payslip_line pl ON pl.payslip_id=ps.id
WHERE ps.payroll_run_id='01M42RA5E3J223DVCKCT1A5221'
ORDER BY p.name_ar,pl.sequence,pl.id;

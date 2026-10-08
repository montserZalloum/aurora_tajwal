\echo 'Payroll audit run after T-2 rest-day acceptance'
SELECT id, accounting_period_id, version_kind, sequence, status, halt_reasons, frozen,
       started_at, finished_at
  FROM payroll_run
 WHERE id = '01M41RF5JBHNESRARERCG8JCNE';

\echo 'Per-employee totals and comparable pre-tax net'
SELECT p.name_ar AS employee_alias, ps.id AS payslip_id, ps.status,
       ps.gross::numeric(18,4) AS gross,
       COALESCE(SUM(pl.amount) FILTER (WHERE pl.line_type = 'ss_employee'), 0)::numeric(18,4) AS employee_ss,
       (ps.gross - COALESCE(SUM(pl.amount) FILTER (WHERE pl.line_type = 'ss_employee'), 0))::numeric(18,4) AS net_before_tax,
       ps.net::numeric(18,4) AS net_after_seeded_tax,
       COALESCE(SUM(pl.amount) FILTER (WHERE pl.line_type = 'income_tax'), 0)::numeric(18,4) AS income_tax
  FROM payslip ps
  JOIN person p ON p.id = ps.person_id
  LEFT JOIN payslip_line pl ON pl.payslip_id = ps.id
 WHERE ps.payroll_run_id = '01M41RF5JBHNESRARERCG8JCNE'
 GROUP BY p.name_ar, ps.id, ps.status, ps.gross, ps.net
 ORDER BY p.name_ar;

\echo 'Per-employee line components'
SELECT p.name_ar AS employee_alias, pl.line_type, pl.hour_class,
       pl.quantity_seconds, pl.unit_rate::numeric(18,8),
       pl.exact_amount::numeric(18,8), pl.amount::numeric(18,4), pl.payable,
       pl.source_status
  FROM payslip ps
  JOIN person p ON p.id = ps.person_id
  JOIN payslip_line pl ON pl.payslip_id = ps.id
 WHERE ps.payroll_run_id = '01M41RF5JBHNESRARERCG8JCNE'
 ORDER BY p.name_ar, pl.sequence, pl.id;

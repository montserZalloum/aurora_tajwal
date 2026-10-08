\echo 'Payroll audit run status'
SELECT id, accounting_period_id, version_kind, sequence, status, halt_reasons, frozen,
       started_at, finished_at
  FROM payroll_run
 WHERE id = '01M41R1X4PD9225JYWPJHA5V3W';

\echo 'Per-employee payslip totals for the audit run'
SELECT p.name_ar AS employee_alias, ps.id AS payslip_id, ps.status,
       ps.gross::numeric(18,4), ps.deductions::numeric(18,4), ps.net::numeric(18,4),
       ps.halt_reason
  FROM payslip ps
  JOIN person p ON p.id = ps.person_id
 WHERE ps.payroll_run_id = '01M41R1X4PD9225JYWPJHA5V3W'
 ORDER BY p.name_ar;

\echo 'Per-employee payroll lines'
SELECT p.name_ar AS employee_alias, pl.line_type, pl.hour_class,
       pl.quantity_seconds, pl.quantity::numeric(18,4), pl.unit_rate::numeric(18,8),
       pl.exact_amount::numeric(18,8), pl.amount::numeric(18,4), pl.payable,
       pl.source_status, pl.attendance_record_id
  FROM payslip ps
  JOIN person p ON p.id = ps.person_id
  JOIN payslip_line pl ON pl.payslip_id = ps.id
 WHERE ps.payroll_run_id = '01M41R1X4PD9225JYWPJHA5V3W'
 ORDER BY p.name_ar, pl.sequence, pl.id;

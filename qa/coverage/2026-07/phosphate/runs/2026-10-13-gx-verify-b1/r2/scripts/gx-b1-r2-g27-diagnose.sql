BEGIN READ ONLY;
SELECT json_build_object(
  'database', current_database(),
  'payrollRunColumns', (SELECT json_agg(column_name ORDER BY ordinal_position)
    FROM information_schema.columns WHERE table_name='payroll_run'),
  'payslipColumns', (SELECT json_agg(column_name ORDER BY ordinal_position)
    FROM information_schema.columns WHERE table_name='payslip'),
  'julyRuns', (SELECT json_agg(json_build_object('id',r.id,'kind',r.version_kind,
    'sequence',r.sequence,'status',r.status)
    ORDER BY r.version_kind,r.sequence)
    FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
    WHERE ap.year_month='2026-07')
)::text;
ROLLBACK;

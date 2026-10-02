SELECT d.code,r.sequence,r.version_kind,r.status
FROM payroll_run r
JOIN accounting_period ap ON ap.id=r.accounting_period_id
JOIN department d ON d.id=ap.department_id
WHERE ap.year_month='2026-08'
  AND r.status='completed'
  AND d.code IN ('CEM-D04','CEM-D03','CEM-D02')
ORDER BY d.code,r.sequence,r.version_kind;

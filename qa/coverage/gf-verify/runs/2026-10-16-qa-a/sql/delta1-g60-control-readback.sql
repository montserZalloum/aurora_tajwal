BEGIN READ ONLY;
SELECT current_database();
WITH target AS (
  SELECT p.id AS person_id FROM person p WHERE p.master_job_number='90000'
), run AS (
  SELECT r.id,r.sequence,r.status FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
  WHERE ap.department_id='01M4XVRAWMNHY9SFP870TVN9T1' AND ap.year_month='2026-05' AND r.version_kind='audit'
  ORDER BY r.sequence DESC LIMIT 1
), line_totals AS (
  SELECT COALESCE(sum(pl.exact_amount) FILTER (WHERE pl.payable AND pl.line_type='basic'),0)::text AS basic_exact,
    COALESCE(sum(pl.amount) FILTER (WHERE pl.payable AND pl.line_type='basic'),0)::text AS basic_4dp,
    COALESCE(sum(pl.amount) FILTER (WHERE pl.payable),0)::text AS gross_4dp
  FROM payslip ps JOIN run r ON r.id=ps.payroll_run_id JOIN target t ON t.person_id=ps.person_id
  JOIN payslip_line pl ON pl.payslip_id=ps.id
), approvals AS (
  SELECT count(DISTINCT ds.id)::int AS sheets,
    count(DISTINCT ai.id) FILTER (WHERE ai.state='completed')::int AS completed
  FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
  WHERE ds.department_id='01M4XVRAWMNHY9SFP870TVN9T1'
    AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'
), basis AS (
  SELECT count(*)::int AS rows FROM run r LEFT JOIN payroll_run_approval_basis b ON b.payroll_run_id=r.id
)
SELECT json_build_object('database',current_database(),'alias','D01',
  'run',(SELECT json_build_object('sequence',sequence,'status',status) FROM run),
  'basic',row_to_json(line_totals),'approvalBasisRows',(SELECT rows FROM basis),
  'approvalSheets',(SELECT sheets FROM approvals),'completedApprovalInstances',(SELECT completed FROM approvals))::text
FROM line_totals;
ROLLBACK;

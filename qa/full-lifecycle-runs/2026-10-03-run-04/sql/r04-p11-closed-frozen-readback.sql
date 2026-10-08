\pset pager off
SELECT current_database() AS database,
       ap.id AS period_id, d.code AS department_code, ap.year_month, ap.status,
       proposer.login AS proposed_by_login, approver.login AS approved_by_login,
       ap.snapshot_run_id, pr.version_kind, pr.sequence, pr.status AS payment_run_status,
       pr.halt_reasons
FROM accounting_period ap
JOIN department d ON d.id=ap.department_id
LEFT JOIN user_account proposer ON proposer.id=ap.proposed_by
LEFT JOIN user_account approver ON approver.id=ap.approved_by
LEFT JOIN payroll_run pr ON pr.id=ap.snapshot_run_id
WHERE ap.id='01M41R1X4QVQQTPT61D00VF008';

SELECT pr.id AS snapshot_run_id, pr.version_kind, pr.status AS payment_run_status,
       COUNT(ps.id) AS payslip_count,
       COUNT(*) FILTER (WHERE ps.status='frozen') AS frozen_payslip_count
FROM payroll_run pr
LEFT JOIN payslip ps ON ps.payroll_run_id=pr.id
WHERE pr.id=(SELECT snapshot_run_id FROM accounting_period WHERE id='01M41R1X4QVQQTPT61D00VF008')
GROUP BY pr.id,pr.version_kind,pr.status;

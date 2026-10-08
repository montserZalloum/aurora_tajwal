\pset pager off
SELECT current_database() AS database, ap.id AS period_id,
       d.code AS department_code, ap.year_month, ap.status,
       proposer.login AS proposed_by_login, approver.login AS approved_by_login,
       ap.reopened_count, reopener.login AS last_reopened_by_login,
       ap.snapshot_run_id, pr.version_kind, pr.status AS payment_run_status,
       pr.halt_reasons
FROM accounting_period ap
JOIN department d ON d.id=ap.department_id
LEFT JOIN user_account proposer ON proposer.id=ap.proposed_by
LEFT JOIN user_account approver ON approver.id=ap.approved_by
LEFT JOIN user_account reopener ON reopener.id=ap.reopened_by
LEFT JOIN payroll_run pr ON pr.id=ap.snapshot_run_id
WHERE ap.id='01M41R1X4QVQQTPT61D00VF008';

SELECT s.period_ref, s.status AS settlement_status,
       COUNT(DISTINCT s.id) AS settlements,
       COUNT(DISTINCT pi.id) AS payment_instructions,
       COUNT(DISTINCT pf.id) AS payment_files,
       MAX(pf.status) AS latest_file_status,
       SUM(s.net_payable)::numeric(18,2) AS total_net_payable_jod,
       MAX(pf.total) FILTER (WHERE pf.status='transmitted')::numeric(18,2) AS transmitted_file_total_jod
FROM settlement s
LEFT JOIN payment_instruction pi ON pi.settlement_id=s.id
LEFT JOIN payment_file pf ON pf.id=pi.payment_file_id
JOIN person p ON p.id=s.person_id
WHERE s.period_ref='2026-07' AND p.name_ar LIKE 'موظف اختبار QA-E%'
GROUP BY s.period_ref,s.status
ORDER BY s.period_ref,s.status;

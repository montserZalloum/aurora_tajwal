BEGIN READ ONLY;
SELECT current_database() AS database;
SELECT max(version)::text AS migration_head FROM schema_migration;
SELECT p.code, EXISTS (
  SELECT 1 FROM role_permission rp JOIN role r ON r.id=rp.role_id
   WHERE rp.permission_id=p.id AND r.code='hr'
) AS hr_role_granted
FROM permission p
WHERE p.code IN ('payroll.leave.correct','payroll.leave.correct_approve')
ORDER BY p.code;
SELECT domain,name_ar,requires_note,requires_approval,count(*) AS matching_reason_count
FROM reason_code
WHERE domain='leave_correction' AND name_ar='عمل الموظف خلال الإجازة' AND retired_at IS NULL
GROUP BY domain,name_ar,requires_note,requires_approval;
SELECT count(DISTINCT u.id) AS active_hr_accounts
FROM user_account u JOIN user_role ur ON ur.user_account_id=u.id JOIN role r ON r.id=ur.role_id
WHERE u.status='active' AND r.code='hr' AND ur.withdrawn_at IS NULL
  AND ur.valid_from <= DATE '2026-05-31' AND (ur.valid_to IS NULL OR ur.valid_to >= DATE '2026-05-01');
SELECT count(*) AS may_2026_daily_sheets
FROM daily_sheet WHERE sheet_date BETWEEN DATE '2026-05-01' AND DATE '2026-05-31';
ROLLBACK;

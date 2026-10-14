BEGIN READ ONLY;
SELECT current_database() AS database_name, MAX(version) AS migration_head FROM schema_migration;
SELECT COUNT(*) AS july_daily_sheets
FROM daily_sheet
WHERE sheet_date >= DATE '2026-07-01' AND sheet_date < DATE '2026-08-01';
SELECT ua.login AS actor_alias, ua.status, r.code AS role_code,
  (ur.valid_from <= CURRENT_DATE AND (ur.valid_to IS NULL OR CURRENT_DATE < ur.valid_to) AND ur.withdrawn_at IS NULL) AS role_current,
  bool_or(p.code = 'attendance.attendance_record.manage') AS has_t2_permission
FROM user_account ua
JOIN user_role ur ON ur.user_account_id = ua.id
JOIN role r ON r.id = ur.role_id
LEFT JOIN role_permission rp ON rp.role_id = r.id
LEFT JOIN permission p ON p.id = rp.permission_id
WHERE ua.login IN ('U-133', 'U-140')
GROUP BY ua.login, ua.status, r.code, ur.valid_from, ur.valid_to, ur.withdrawn_at
ORDER BY ua.login, r.code;
ROLLBACK;

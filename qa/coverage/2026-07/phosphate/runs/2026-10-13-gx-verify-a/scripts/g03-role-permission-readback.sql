SELECT
  ua.login AS actor_alias,
  ua.status,
  r.code AS role_code,
  (r.realm = ua.realm) AS realm_match,
  (
    ur.valid_from <= CURRENT_DATE
    AND (ur.valid_to IS NULL OR CURRENT_DATE < ur.valid_to)
    AND ur.withdrawn_at IS NULL
  ) AS role_current,
  bool_or(p.code = 'attendance.attendance_record.manage') AS has_t2_permission
FROM user_account ua
JOIN user_role ur ON ur.user_account_id = ua.id
JOIN role r ON r.id = ur.role_id
LEFT JOIN role_permission rp ON rp.role_id = r.id
LEFT JOIN permission p ON p.id = rp.permission_id
WHERE ua.login IN ('U-133', 'U-140', 'U-152')
GROUP BY ua.login, ua.status, ua.realm, r.code, r.realm, ur.valid_from, ur.valid_to, ur.withdrawn_at
ORDER BY r.code;

SELECT
  ua.login AS actor_alias,
  string_agg(DISTINCT r.code, ', ' ORDER BY r.code) AS current_non_superadmin_roles,
  bool_or(p.code = 'iam.user_account.read') AS can_read_a13,
  bool_or(p.code = 'iam.users.grant_role') AS can_grant_role_a13,
  bool_or(p.code = 'iam.users.set_scope') AS can_set_scope_a13,
  bool_or(p.code = 'workflow.approval_chain.update') AS can_update_a14,
  bool_or(p.code = 'attendance.attendance_record.manage') AS can_open_t2,
  bool_or(p.code = 'audit.reason_code.read') AS can_read_a21,
  bool_or(p.code IN ('iam.users.invite', 'iam.external.invite')) AS can_invite_users,
  bool_or(p.code = 'iam.external.offboard') AS can_offboard_external
FROM user_account ua
JOIN user_role ur ON ur.user_account_id = ua.id
JOIN role r ON r.id = ur.role_id
JOIN role_permission rp ON rp.role_id = r.id
JOIN permission p ON p.id = rp.permission_id
WHERE ua.realm = 'staff'
  AND ua.status = 'active'
  AND ua.login ~ '^U-[0-9]+$'
  AND ur.valid_from <= CURRENT_DATE
  AND (ur.valid_to IS NULL OR CURRENT_DATE < ur.valid_to)
  AND ur.withdrawn_at IS NULL
  AND r.code <> 'super_admin'
  AND p.code IN (
    'iam.user_account.read', 'iam.users.grant_role', 'iam.users.set_scope',
    'workflow.approval_chain.update', 'attendance.attendance_record.manage',
    'iam.users.invite', 'iam.external.invite', 'iam.external.offboard'
  )
GROUP BY ua.login
HAVING bool_or(p.code IN (
  'iam.users.grant_role', 'iam.users.set_scope', 'workflow.approval_chain.update',
  'iam.users.invite', 'iam.external.invite', 'iam.external.offboard'
))
ORDER BY ua.login;

SELECT ua.login AS actor_alias, r.code AS current_role
FROM user_account ua
JOIN user_role ur ON ur.user_account_id = ua.id
JOIN role r ON r.id = ur.role_id
JOIN role_permission rp ON rp.role_id = r.id
JOIN permission p ON p.id = rp.permission_id
WHERE ua.realm = 'staff'
  AND ua.status = 'active'
  AND ua.login ~ '^U-[0-9]+$'
  AND ur.valid_from <= CURRENT_DATE
  AND (ur.valid_to IS NULL OR CURRENT_DATE < ur.valid_to)
  AND ur.withdrawn_at IS NULL
  AND r.code <> 'super_admin'
  AND p.code = 'audit.reason_code.read'
ORDER BY ua.login, r.code;

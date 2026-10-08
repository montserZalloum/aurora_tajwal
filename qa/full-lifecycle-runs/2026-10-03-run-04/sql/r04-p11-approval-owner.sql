\pset pager off
SELECT d.code AS department, cp.id AS close_policy_id,
       CASE WHEN cp.department_id IS NULL THEN 'entity' ELSE 'department' END AS scope_level,
       proposer.code AS proposer_role, approver.code AS approver_role,
       cp.valid_from, cp.valid_to
FROM department d
JOIN site s ON s.id=d.site_id
JOIN close_policy cp ON cp.legal_entity_id=s.legal_entity_id
  AND (cp.department_id=d.id OR cp.department_id IS NULL)
JOIN role proposer ON proposer.id=cp.proposer_role_id
JOIN role approver ON approver.id=cp.approver_role_id
WHERE d.code='QA-PHX-R04-D1'
  AND cp.valid_from<=CURRENT_DATE
  AND (cp.valid_to IS NULL OR cp.valid_to>CURRENT_DATE)
ORDER BY (cp.department_id IS NOT NULL) DESC,cp.valid_from DESC;

SELECT ua.login, r.code AS role_code, p.code AS permission_code,
       ds.scope_kind, COALESCE(c.code,s.code,d.code,ds.scope_ref) AS scope_code
FROM user_account ua
JOIN user_role ur ON ur.user_account_id=ua.id AND ur.withdrawn_at IS NULL
  AND ur.valid_from<=CURRENT_DATE AND (ur.valid_to IS NULL OR ur.valid_to>=CURRENT_DATE)
JOIN role r ON r.id=ur.role_id
JOIN role_permission rp ON rp.role_id=r.id
JOIN permission p ON p.id=rp.permission_id
LEFT JOIN data_scope ds ON ds.user_account_id=ua.id AND ds.withdrawn_at IS NULL
  AND ds.valid_from<=CURRENT_DATE AND (ds.valid_to IS NULL OR ds.valid_to>=CURRENT_DATE)
LEFT JOIN client c ON ds.scope_kind='client' AND c.id=ds.scope_ref
LEFT JOIN site s ON ds.scope_kind='site' AND s.id=ds.scope_ref
LEFT JOIN department d ON ds.scope_kind='department' AND d.id=ds.scope_ref
WHERE ua.login IN ('U-133','U-140') AND ua.status='active'
  AND p.code='payroll.period.approve_close'
ORDER BY ua.login,scope_code;

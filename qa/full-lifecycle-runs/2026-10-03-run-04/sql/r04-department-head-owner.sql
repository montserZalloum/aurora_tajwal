\pset pager off
SELECT DISTINCT ua.login,r.code AS role_code,ds.scope_kind,
       COALESCE(c.code,s.code,d.code,ds.scope_ref) AS scope_code
FROM user_account ua
JOIN user_role ur ON ur.user_account_id=ua.id AND ur.withdrawn_at IS NULL AND ur.valid_from<=CURRENT_DATE AND (ur.valid_to IS NULL OR ur.valid_to>=CURRENT_DATE)
JOIN role r ON r.id=ur.role_id
JOIN role_permission rp ON rp.role_id=r.id
JOIN permission p ON p.id=rp.permission_id
JOIN data_scope ds ON ds.user_account_id=ua.id AND ds.withdrawn_at IS NULL AND ds.valid_from<=CURRENT_DATE AND (ds.valid_to IS NULL OR ds.valid_to>=CURRENT_DATE)
LEFT JOIN client c ON ds.scope_kind='client' AND c.id=ds.scope_ref
LEFT JOIN site s ON ds.scope_kind='site' AND s.id=ds.scope_ref
LEFT JOIN department d ON ds.scope_kind='department' AND d.id=ds.scope_ref
WHERE ua.status='active' AND r.code='department_head'
  AND p.code='attendance.queue.manage'
  AND ((ds.scope_kind='client' AND c.code='CL-02') OR (ds.scope_kind='site' AND s.code='QA-PHX-R04-S1') OR (ds.scope_kind='department' AND d.code='QA-PHX-R04-D1'))
ORDER BY ua.login,ds.scope_kind;

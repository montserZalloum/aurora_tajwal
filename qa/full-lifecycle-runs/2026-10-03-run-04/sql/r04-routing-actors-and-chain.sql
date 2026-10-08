\pset pager off
\pset null '(null)'
SELECT 'CL-02' AS client_code, ac.name_ar AS chain_name, ast.sequence, r.code AS role_code, ast.station_kind, ast.required
FROM approval_chain ac
JOIN client c ON c.id=ac.scope_ref
JOIN approval_station ast ON ast.chain_id=ac.id
JOIN role r ON r.id=ast.role_id
WHERE ac.scope_kind='client' AND c.code='CL-02' AND ac.valid_to IS NULL
ORDER BY ast.sequence;
SELECT ua.login, r.code AS role_code, p.code AS permission_code, c.code AS scoped_client
FROM user_account ua
JOIN user_role ur ON ur.user_account_id=ua.id AND ur.withdrawn_at IS NULL AND ur.valid_from<=CURRENT_DATE AND (ur.valid_to IS NULL OR ur.valid_to>=CURRENT_DATE)
JOIN role r ON r.id=ur.role_id
LEFT JOIN role_permission rp ON rp.role_id=r.id
LEFT JOIN permission p ON p.id=rp.permission_id
LEFT JOIN data_scope ds ON ds.user_account_id=ua.id AND ds.scope_kind='client' AND ds.scope_ref=(SELECT id FROM client WHERE code='CL-02') AND ds.withdrawn_at IS NULL AND (ds.valid_to IS NULL OR ds.valid_to>=CURRENT_DATE)
LEFT JOIN client c ON c.id=ds.scope_ref
WHERE ua.status='active' AND (r.code IN ('site_manager','project_manager','external_client_rep') OR p.code='workflow.approval.batch')
ORDER BY ua.login, r.code, p.code;

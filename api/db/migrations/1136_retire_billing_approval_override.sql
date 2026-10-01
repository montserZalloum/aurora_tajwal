-- 1136 · PD-657 retires the old client-approval invoice override permanently.
-- Remove grants first so the migration is safe against the role_permission foreign key.

DELETE FROM role_permission rp
 USING permission p
 WHERE rp.permission_id = p.id
   AND p.code = 'billing.invoice.issue_without_client_approval';

DELETE FROM permission
 WHERE code = 'billing.invoice.issue_without_client_approval';

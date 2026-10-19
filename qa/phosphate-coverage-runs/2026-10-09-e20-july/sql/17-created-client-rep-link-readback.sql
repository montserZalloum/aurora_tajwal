-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only only; filters by the run's QA alias.
SELECT json_build_object(
  'active', ua.status = 'active',
  'external', ua.realm = 'external',
  'linkedClient', el.client_id = c.id,
  'clientScope', EXISTS (
    SELECT 1 FROM data_scope ds
    WHERE ds.user_account_id = ua.id AND ds.scope_kind = 'client'
      AND ds.scope_ref = c.id AND ds.withdrawn_at IS NULL
  ),
  'clientRole', EXISTS (
    SELECT 1 FROM user_role ur JOIN role r ON r.id = ur.role_id
    WHERE ur.user_account_id = ua.id AND r.code = 'external_client_rep' AND ur.withdrawn_at IS NULL
  )
)
FROM user_account ua
JOIN client c ON c.code = 'PHOSPHATE'
LEFT JOIN external_user_link el ON el.user_account_id = ua.id
WHERE ua.login = 'qa-e20-july-client2';

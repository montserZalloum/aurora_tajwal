SELECT json_build_object('login', ua.login, 'status', ua.status, 'realm', ua.realm,
  'client_linked', el.client_id=(SELECT id FROM client WHERE code='AMCO'),
  'client_role', EXISTS (SELECT 1 FROM user_role ur JOIN role r ON r.id=ur.role_id
    WHERE ur.user_account_id=ua.id AND r.code='external_client_rep' AND ur.withdrawn_at IS NULL),
  'client_scope', EXISTS (SELECT 1 FROM data_scope ds WHERE ds.user_account_id=ua.id
    AND ds.scope_kind='client' AND ds.scope_ref=(SELECT id FROM client WHERE code='AMCO')
    AND ds.withdrawn_at IS NULL))
FROM user_account ua LEFT JOIN external_user_link el ON el.user_account_id=ua.id
WHERE ua.login='qa-amco-july-client-rep';

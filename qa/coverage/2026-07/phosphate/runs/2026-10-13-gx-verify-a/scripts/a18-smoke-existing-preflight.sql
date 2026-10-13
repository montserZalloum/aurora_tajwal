\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT json_build_object(
  'activeLinkedRepresentatives', count(DISTINCT ua.id) FILTER (WHERE ua.status = 'active' AND el.client_id IS NOT NULL AND l.offboarded_at IS NULL),
  'openOffboardRows', count(DISTINCT l.user_account_id) FILTER (WHERE l.offboarded_at IS NULL),
  'scopeStartsOnRunDate', count(DISTINCT ds.id) FILTER (WHERE ds.valid_from = DATE '2026-10-13')
)
FROM user_account ua
LEFT JOIN external_user_link l ON l.user_account_id = ua.id
LEFT JOIN external_user_link el ON el.user_account_id = ua.id
LEFT JOIN data_scope ds ON ds.user_account_id = ua.id AND ds.scope_kind = 'client'
WHERE ua.realm = 'external' AND ua.status = 'active';
ROLLBACK;

\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT json_build_object(
  'accountMatches', count(DISTINCT ua.id),
  'activeAccounts', count(DISTINCT ua.id) FILTER (WHERE ua.status = 'active'),
  'offboardedRows', count(DISTINCT l.user_account_id) FILTER (WHERE l.offboarded_at IS NOT NULL),
  'scopeRows', count(DISTINCT ds.id),
  'scopeStartsOnRunDate', count(DISTINCT ds.id) FILTER (WHERE ds.valid_from = DATE '2026-10-13'),
  'invalidStoredRanges', count(DISTINCT ds.id) FILTER (WHERE ds.valid_to IS NOT NULL AND ds.valid_to <= ds.valid_from)
)
FROM user_account ua
JOIN external_user_link l ON l.user_account_id = ua.id
LEFT JOIN data_scope ds ON ds.user_account_id = ua.id AND ds.scope_kind = 'client'
WHERE ua.realm = 'external' AND ua.display_name = 'QA U171h';
SELECT pg_get_constraintdef(oid) AS data_scope_valid_range_definition
FROM pg_constraint
WHERE conname = 'data_scope_valid_range' AND conrelid = 'data_scope'::regclass;
ROLLBACK;

-- 1127 · P4 delta 1 — approval actions need a real FK-backed actor for automated restarts.
-- `system` is the reserved actor id already used by classification and job workflows. It has
-- no password, roles, or data scopes; this row only satisfies audit foreign keys.
INSERT INTO user_account (id, legal_entity_id, realm, login, display_name, status)
VALUES ('system', default_legal_entity_id(), 'staff', 'system', 'النظام', 'active')
ON CONFLICT DO NOTHING;

COMMENT ON COLUMN approval_action.actor_id IS
  'Human actor or the reserved system user for automated workflow actions; never substitutes the sheet preparer for a job.';

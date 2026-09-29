-- Reason vocabularies belong to legal entities. Keep legacy ids and FK references
-- intact while allowing the same domain/code to be configured independently.
-- The entity-aware index keeps the old constraint's NAME: lookup-catalogue.service.ts maps
-- `reason_code_domain_code_key` to A-6's 409 LookupCodeExists for the reason kinds.
ALTER TABLE reason_code ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE reason_code DROP CONSTRAINT IF EXISTS reason_code_domain_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS reason_code_domain_code_key
  ON reason_code (legal_entity_id, domain, code);

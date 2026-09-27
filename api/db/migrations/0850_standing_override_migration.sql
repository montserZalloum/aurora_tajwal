-- P8-T12: group standing-override proposals from one migration register without
-- changing the override state machine or making historical overrides look migrated.
ALTER TABLE "override" ADD COLUMN migration_id TEXT;

COMMENT ON COLUMN "override".migration_id IS
  'Groups override rows created by one standing-register migration; NULL on ordinary overrides (R-16, W2-4).';

CREATE INDEX override_migration_tenant_idx
  ON "override" (legal_entity_id, migration_id)
  WHERE migration_id IS NOT NULL;

COMMENT ON INDEX override_migration_tenant_idx IS
  'Supports entity-scoped reads of every override proposal in a standing-register migration (R-16, W2-4).';

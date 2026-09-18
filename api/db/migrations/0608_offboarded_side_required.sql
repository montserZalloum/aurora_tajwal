-- 0608 · every offboarding names its side (PD-450 T07, carried forward from 0604/T01a)
--
-- 0604 added `offboarded_side` but deliberately did NOT land this CHECK: at that point
-- `external.service.ts`'s `offboard()` never set the column (`OffboardUserInput` carried
-- no `side` field at all), so the CHECK would have turned the very next `offboard()` call
-- — including `gates/p1/external-lifecycle.spec.ts`'s already-green "A-18 · the client
-- offboards its own person" — red. 0604's own comment named the deferral explicitly:
-- "reinstate this CHECK ... in the same commit that teaches offboard() to write the
-- column." This is that commit: `external.service.ts`'s `offboard()` (P6-T07) now writes
-- `offboarded_side` on every offboarding, defaulting a caller that omits `side` (the
-- gate spec's own direct-service calls) to `'tajwal'`.
--
-- NOT VALID: existing rows may have been offboarded before this migration (0604 → this
-- migration is additive, nothing enforced `offboarded_side` in between) and are not
-- rescanned. Every WRITE from this point on — INSERT or UPDATE — is validated
-- immediately; NOT VALID only skips the one-time scan of rows already on disk.

ALTER TABLE external_user_link
  ADD CONSTRAINT external_user_link_offboarding_has_side
    CHECK (offboarded_at IS NULL OR offboarded_side IS NOT NULL) NOT VALID;

COMMENT ON CONSTRAINT external_user_link_offboarding_has_side ON external_user_link IS
  'PD-450 T07, carried forward from 0604''s deferral. Mirrors '
  'external_user_link_offboarding_has_reason (0105): an offboarding without a reason or '
  'a side is a fact nobody can audit afterwards. NOT VALID — see the migration header.';

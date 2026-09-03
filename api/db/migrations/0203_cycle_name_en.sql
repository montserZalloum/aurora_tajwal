-- 0203 · the column `0202` said was already there
--
-- `packages/contracts` declares `name_en` on BOTH `CreateCycleInput` and `CycleRow`, and
-- migration 0202's own comment states that «`shift_type` and `cycle_definition` both carry
-- `name_en`». `shift_type` does. `cycle_definition` never did.
--
-- What that combination produces is not an error anybody sees. The Zod schema accepts
-- `name_en`, the request validates, the service drops it on the floor for want of a column
-- to put it in, and `GET /cycles` reads back `NULL` — a field accepted, validated and
-- silently discarded, which is the same class of defect as a control that is present, green
-- and doing nothing. P2-T04's lane hit it, worked around it with `NULL::text AS name_en`
-- rather than writing a migration outside its brief, and reported it. This is the fix.
--
-- CONVENTIONS §3 forbids editing a merged migration, so 0202's sentence stays wrong and
-- this file is the correction — the same shape as PD-88, where 0201 promised the refresh
-- function would arrive in a file that had been taken by something else.

ALTER TABLE cycle_definition ADD COLUMN name_en TEXT;

COMMENT ON COLUMN cycle_definition.name_en IS
  'The English name, nullable like every other name_en in the schema. Added in 0203: the '
  'contracts declared it and 0202 claimed it existed, so a cycle POSTed with one had it '
  'accepted and discarded (PD-93).';

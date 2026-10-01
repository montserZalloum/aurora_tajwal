-- R-2 generation state: when the generator last wrote a snapshot's days.
--
-- R-2 must say whether a cycle has been generated and when. `created_at` answers only the
-- first generation; a regeneration that changed days reuses the same `roster_pattern` row
-- (the BR-14 identity: code + period_kind + period_start), so nothing recorded it until now.
-- Set by `generator/yearly-plan.ts` on a create and on a regeneration that wrote a day.
-- Automatic synchronisation after a cycle edit is not a generation: it is audited per pattern
-- (`audit_event.after.mode = 'sync'`), not stamped here.
--
-- NULL for authored patterns and for the continuous `period_kind = 'cycle'` roster cache
-- (0735). Existing generated snapshots are backfilled with `created_at` — the one generation
-- time that is actually known for them.

ALTER TABLE roster_pattern ADD COLUMN IF NOT EXISTS last_generated_at timestamptz;

UPDATE roster_pattern
   SET last_generated_at = created_at
 WHERE generated_from_cycle_id IS NOT NULL
   AND period_kind <> 'cycle'
   AND last_generated_at IS NULL;

COMMENT ON COLUMN roster_pattern.last_generated_at IS
  'When POST /cycles/{id}/generate last created this snapshot or changed one of its days; NULL for authored and cycle-cache patterns.';

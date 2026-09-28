-- 0735 · cycle-backed assignments: the cycle, not a finite snapshot, is an assignment's roster
--
-- THE DEFECT. `pattern_assignment` pointed at whatever `roster_pattern` the user picked, and
-- every reader (shift windows, cleaning, classification, `rostering_day`, variance, billing)
-- reads `pattern_assignment → pattern_day` by date. A GENERATED pattern is a snapshot of its
-- cycle over a hand-typed `[from, to]`, so an assignment that started before `from` or ran
-- past `to` — every open-ended assignment to a monthly slice, from the first of the next
-- month — silently had NO roster, although `cycle_definition` (anchor + sequence, walked
-- with a positive modulo in `generator/cycle.ts`) knows every date in both directions.
--
-- THE SHAPE. One continuous pattern per (cycle, crew offset): `period_kind = 'cycle'`.
-- Every assignment to a generated pattern is stored against it (`generator/cycle-cache.ts`),
-- and its `pattern_day` rows are a CACHE of the cycle, filled on demand for each
-- assignment's whole validity window. Readers are unchanged: the rows they join are simply
-- always there. `period_start`/`period_end` on a cycle pattern are the cache's current
-- bounds, not a validity period — they move as the cache grows.
--
-- Authored patterns are untouched: an authored pattern is an explicit schedule, not a
-- cycle, and an assignment to one keeps exactly its old meaning.

ALTER TABLE roster_pattern DROP CONSTRAINT roster_pattern_period_kind_check;
ALTER TABLE roster_pattern
  ADD CONSTRAINT roster_pattern_period_kind_check
    CHECK (period_kind IN ('monthly_slice', 'date_range', 'yearly_plan', 'cycle')),
  -- A cycle pattern is always generated: it has no days of its own to author.
  ADD CONSTRAINT roster_pattern_cycle_is_generated
    CHECK (period_kind <> 'cycle' OR (generated_from_cycle_id IS NOT NULL AND person_id IS NULL));

-- One live cache per (cycle, crew offset): two would let two contracts on the same crew
-- disagree about the same date.
CREATE UNIQUE INDEX roster_pattern_one_cycle_cache
  ON roster_pattern (generated_from_cycle_id, crew_offset)
  WHERE period_kind = 'cycle' AND retired_at IS NULL;

-- ------------------------------------------------------------------ backfill
--
-- Existing assignments to generated snapshots move onto their cycle pattern. HISTORY IS
-- PRESERVED BY COPYING, NOT RECOMPUTING: the cache is seeded with the snapshots' own rows
-- (holiday conversions included), so every date that had a roster keeps exactly the day it
-- had even if the cycle was edited after generation. Dates no snapshot covered are filled
-- later from the cycle (the API's coverage sweep), never inside a closed month.
--
-- A (cycle, offset) group whose snapshots DISAGREE on some date (the cycle was edited
-- between two generations and both are assigned) cannot be merged into one cache without
-- rewriting somebody's history. Those assignments are left on their snapshot, exactly as
-- before, and listed by the NOTICE below.

CREATE TEMP TABLE _0735_group ON COMMIT DROP AS
SELECT rp.generated_from_cycle_id AS cycle_id, rp.crew_offset
  FROM pattern_assignment pa
  JOIN roster_pattern rp ON rp.id = pa.roster_pattern_id
 WHERE rp.generated_from_cycle_id IS NOT NULL
   AND rp.period_kind <> 'cycle'
 GROUP BY 1, 2;

CREATE TEMP TABLE _0735_unsafe ON COMMIT DROP AS
SELECT DISTINCT rp.generated_from_cycle_id AS cycle_id, rp.crew_offset
  FROM pattern_day pd
  JOIN roster_pattern rp ON rp.id = pd.roster_pattern_id
 WHERE rp.generated_from_cycle_id IS NOT NULL
   AND rp.period_kind <> 'cycle'
   AND EXISTS (SELECT 1 FROM pattern_assignment pa WHERE pa.roster_pattern_id = rp.id)
 GROUP BY rp.generated_from_cycle_id, rp.crew_offset, pd.date
HAVING count(DISTINCT (pd.day_kind, pd.seconds, pd.shift_type_id, pd.boundary_split, pd.boundary_role)) > 1;

CREATE TEMP TABLE _0735_cache ON COMMIT DROP AS
SELECT g.cycle_id, g.crew_offset,
       '0735' || upper(substr(md5(g.cycle_id || ':' || g.crew_offset), 1, 22)) AS id
  FROM _0735_group g
 WHERE NOT EXISTS (
         SELECT 1 FROM _0735_unsafe u WHERE u.cycle_id = g.cycle_id AND u.crew_offset = g.crew_offset
       );

INSERT INTO roster_pattern
  (id, legal_entity_id, scope_site_id, scope_department_id, code, name_ar, name_en,
   period_kind, period_start, period_end, generated_from_cycle_id, generator_version,
   crew_offset, created_by)
SELECT c.id, cd.legal_entity_id, cd.scope_site_id, cd.scope_department_id,
       CASE WHEN c.crew_offset = 0 THEN cd.code ELSE cd.code || '@' || c.crew_offset END,
       cd.name_ar || ' — مستمر',
       CASE WHEN cd.name_en IS NULL THEN NULL ELSE cd.name_en || ' — continuous' END,
       'cycle',
       days.first_day, days.last_day,
       cd.id, 1, c.crew_offset, 'migration:0735'
  FROM _0735_cache c
  JOIN cycle_definition cd ON cd.id = c.cycle_id
  JOIN LATERAL (
    SELECT min(pd.date) AS first_day, max(pd.date) AS last_day
      FROM pattern_day pd
      JOIN roster_pattern rp ON rp.id = pd.roster_pattern_id
     WHERE rp.generated_from_cycle_id = c.cycle_id
       AND rp.crew_offset = c.crew_offset
       AND rp.period_kind <> 'cycle'
       AND EXISTS (SELECT 1 FROM pattern_assignment pa WHERE pa.roster_pattern_id = rp.id)
  ) days ON days.first_day IS NOT NULL;

INSERT INTO pattern_day
  (roster_pattern_id, date, day_kind, seconds, shift_type_id, boundary_split, boundary_role)
SELECT DISTINCT ON (c.id, pd.date)
       c.id, pd.date, pd.day_kind, pd.seconds, pd.shift_type_id, pd.boundary_split, pd.boundary_role
  FROM _0735_cache c
  JOIN roster_pattern rp
    ON rp.generated_from_cycle_id = c.cycle_id
   AND rp.crew_offset = c.crew_offset
   AND rp.period_kind <> 'cycle'
  JOIN pattern_day pd ON pd.roster_pattern_id = rp.id
 WHERE EXISTS (SELECT 1 FROM pattern_assignment pa WHERE pa.roster_pattern_id = rp.id)
   AND EXISTS (SELECT 1 FROM roster_pattern made WHERE made.id = c.id)
 ORDER BY c.id, pd.date;

UPDATE pattern_assignment pa
   SET roster_pattern_id = c.id
  FROM roster_pattern rp, _0735_cache c
 WHERE rp.id = pa.roster_pattern_id
   AND rp.generated_from_cycle_id = c.cycle_id
   AND rp.crew_offset = c.crew_offset
   AND rp.period_kind <> 'cycle'
   AND EXISTS (SELECT 1 FROM roster_pattern made WHERE made.id = c.id);

DO $$
DECLARE
  left_behind int;
BEGIN
  SELECT count(*) INTO left_behind
    FROM pattern_assignment pa
    JOIN roster_pattern rp ON rp.id = pa.roster_pattern_id
    JOIN _0735_unsafe u ON u.cycle_id = rp.generated_from_cycle_id AND u.crew_offset = rp.crew_offset
   WHERE rp.period_kind <> 'cycle';
  IF left_behind > 0 THEN
    RAISE NOTICE '0735: % assignment(s) stay on their generated snapshot: their (cycle, crew offset) snapshots disagree on some date', left_behind;
  END IF;
END $$;

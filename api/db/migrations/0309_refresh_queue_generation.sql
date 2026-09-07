-- 0309 · a consumed pair must become outstanding again when it is dirtied again (PD-281,
-- P3-FIX-09)
--
-- 0201's five enqueue triggers write `rostering_projection_refresh_queue` with `ON CONFLICT
-- (employment_contract_id, period) DO NOTHING`. A pair's `enqueued_at` and `reason` are
-- therefore frozen at whichever write FIRST dirtied it — a SECOND write to the same pair
-- leaves no trace at the row level. 0205 and 0298 both changed only the CONSUMPTION side
-- (`consumed_at`, then `rostering_refresh_consumption(contract, period, consumer)`); neither
-- touched the enqueue side. So once every registered consumer has drained a pair, a later
-- roster change on that same (contract, period) is invisible forever: the queue row already
-- exists, the trigger's `DO NOTHING` fires, the consumption rows stand, and the anti-join
-- `projections/drain.ts:35-52` reads is empty for every consumer, for the rest of that pair's
-- life. `drain.ts:110-140` names this as a property — «a row is read and marked at most once
-- across its whole life» — and that sentence is the defect PD-281 found.
--
-- The queue row grows a monotonic `generation`, bumped by the five enqueue functions on a
-- conflict instead of doing nothing; the consumption row remembers the generation it was
-- consumed AT. Outstanding-for-a-consumer becomes `queue.generation >
-- COALESCE(consumption.consumed_generation, 0)` rather than a plain anti-join, so a pair is
-- outstanding again exactly when it has been dirtied since the last generation that consumer
-- consumed — «at most once PER GENERATION», not «at most once across its whole life».
--
-- No DELETE anywhere (INV-10): the queue row is never removed, and the five function bodies
-- below are otherwise byte-identical to 0201's — same `months_in_range` expansion, same
-- names, same triggers (`CREATE OR REPLACE FUNCTION` re-attaches to the triggers 0201 already
-- created, so no `CREATE TRIGGER` is repeated here) — with one addition each: `SELECT
-- DISTINCT` on the enqueued columns. `DO NOTHING` tolerated a single INSERT statement
-- proposing the same (employment_contract_id, period) twice — e.g. a whole month of
-- `pattern_day` rows written in ONE statement (`seedPatternDays`'s own comment: "a 403-day
-- plan is one insert, not 403"), which all map to the same (contract, period) pair —
-- because Postgres just re-applies "do nothing" harmlessly to every duplicate. `DO UPDATE`
-- does not tolerate it: "ON CONFLICT DO UPDATE command cannot affect row a second time" is
-- Postgres refusing to define which of two proposed updates to the same row should win
-- inside one command. `SELECT DISTINCT` collapses the duplicates the LATERAL expansion can
-- produce before the `INSERT` ever sees them, changing nothing about which pairs end up
-- enqueued. Each `DISTINCT` carries `ORDER BY 1, 2` besides — not for the output (a
-- statement trigger's `SELECT` result is never read), but so that two concurrent statements
-- proposing the SAME two pairs always acquire the two rows' locks in the SAME order; without
-- it, `DISTINCT`'s own hashing/sorting can order the two rows differently between two
-- sessions and a `40P01` deadlock (with nothing on the write path to retry it) becomes
-- possible on exactly the pattern this migration exists to make common — two write paths
-- re-dirtying the same handful of pairs.
--
-- One index is DROPPED with this migration, found in adversarial review: `0201`'s
-- `rostering_projection_refresh_queue_enqueued` on `(enqueued_at)` (0201:180-181) has no
-- reader — `grep enqueued_at api/src` finds it only in `drain.ts`'s own comments, never in a
-- `WHERE`/`ORDER BY`. Before this migration that index cost one write per enqueue; after it,
-- every RE-dirty of an already-queued pair is a `DO UPDATE` that bumps `enqueued_at`, which
-- is a NON-HOT update specifically because it touches an indexed column — so the same
-- unread index now grows on every re-dirty of a table `INV-10` never lets shrink. Kept only
-- for `enqueued_at`'s own ordering (`0201`'s comment), which nothing queries by.

DROP INDEX rostering_projection_refresh_queue_enqueued;

ALTER TABLE rostering_projection_refresh_queue
  ADD COLUMN generation INT NOT NULL DEFAULT 1;

COMMENT ON COLUMN rostering_projection_refresh_queue.generation IS
  'Bumped by the enqueue functions'' ON CONFLICT DO UPDATE (PD-281) every time a write '
  're-dirties an already-queued pair. A consumer''s own last-consumed generation, compared '
  'against this, is what makes a drained pair outstanding again after a later change.';

ALTER TABLE rostering_refresh_consumption
  ADD COLUMN consumed_generation INT NOT NULL DEFAULT 1;

COMMENT ON COLUMN rostering_refresh_consumption.consumed_generation IS
  'The queue row''s `generation` this consumer had actually seen as of its last mark. '
  'Outstanding-for-a-consumer is `queue.generation > consumed_generation` (PD-281) — a plain '
  'anti-join stops distinguishing "never consumed" from "consumed an earlier generation."';

CREATE OR REPLACE FUNCTION rostering_enqueue_from_assignment() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO rostering_projection_refresh_queue (employment_contract_id, period, reason)
  SELECT DISTINCT touched.employment_contract_id, m.period, 'pattern_assignment'
    FROM (
      SELECT employment_contract_id, valid_from, valid_to FROM changed_rows
    ) AS touched
    CROSS JOIN LATERAL months_in_range(
      touched.valid_from,
      COALESCE(touched.valid_to - 1, (touched.valid_from + INTERVAL '2 years')::date)
    ) AS m(period)
   ORDER BY 1, 2
  ON CONFLICT (employment_contract_id, period) DO UPDATE
    SET generation  = rostering_projection_refresh_queue.generation + 1,
        enqueued_at = now(),
        reason      = EXCLUDED.reason;

  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION rostering_enqueue_from_assignment_old() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO rostering_projection_refresh_queue (employment_contract_id, period, reason)
  SELECT DISTINCT touched.employment_contract_id, m.period, 'pattern_assignment'
    FROM (
      SELECT employment_contract_id, valid_from, valid_to FROM changed_rows
    ) AS touched
    CROSS JOIN LATERAL months_in_range(
      touched.valid_from,
      COALESCE(touched.valid_to - 1, (touched.valid_from + INTERVAL '2 years')::date)
    ) AS m(period)
   ORDER BY 1, 2
  ON CONFLICT (employment_contract_id, period) DO UPDATE
    SET generation  = rostering_projection_refresh_queue.generation + 1,
        enqueued_at = now(),
        reason      = EXCLUDED.reason;

  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION rostering_enqueue_from_override() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO rostering_projection_refresh_queue (employment_contract_id, period, reason)
  SELECT DISTINCT employment_contract_id, to_char(date, 'YYYY-MM')::char(7), 'transition_day_override'
    FROM changed_rows
   ORDER BY 1, 2
  ON CONFLICT (employment_contract_id, period) DO UPDATE
    SET generation  = rostering_projection_refresh_queue.generation + 1,
        enqueued_at = now(),
        reason      = EXCLUDED.reason;

  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION rostering_enqueue_from_pattern_day() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO rostering_projection_refresh_queue (employment_contract_id, period, reason)
  SELECT DISTINCT a.employment_contract_id, to_char(c.date, 'YYYY-MM')::char(7), 'pattern_day'
    FROM (SELECT DISTINCT roster_pattern_id, date FROM changed_rows) AS c
    JOIN pattern_assignment a
      ON a.roster_pattern_id = c.roster_pattern_id
     AND a.valid_from <= c.date
     AND (a.valid_to IS NULL OR c.date < a.valid_to)
   ORDER BY 1, 2
  ON CONFLICT (employment_contract_id, period) DO UPDATE
    SET generation  = rostering_projection_refresh_queue.generation + 1,
        enqueued_at = now(),
        reason      = EXCLUDED.reason;

  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION rostering_enqueue_from_special_period() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO rostering_projection_refresh_queue (employment_contract_id, period, reason)
  SELECT DISTINCT a.employment_contract_id, m.period, 'special_period_adjustment'
    FROM changed_rows w
    JOIN pattern_assignment a
      ON daterange(a.valid_from, a.valid_to, '[)') && daterange(w.valid_from, w.valid_to, '[)')
    JOIN roster_pattern p ON p.id = a.roster_pattern_id
    JOIN site s           ON s.id = p.scope_site_id
    CROSS JOIN LATERAL months_in_range(
      GREATEST(a.valid_from, w.valid_from),
      LEAST(COALESCE(a.valid_to - 1, DATE '2100-12-31'), w.valid_to - 1)
    ) AS m(period)
   WHERE (w.roster_pattern_id IS NULL OR w.roster_pattern_id = p.id)
     AND (w.scope_kind = 'legal_entity'
       OR (w.scope_kind = 'client'     AND s.client_id = w.scope_ref)
       OR (w.scope_kind = 'site'       AND s.id = w.scope_ref)
       OR (w.scope_kind = 'department' AND p.scope_department_id = w.scope_ref))
   ORDER BY 1, 2
  ON CONFLICT (employment_contract_id, period) DO UPDATE
    SET generation  = rostering_projection_refresh_queue.generation + 1,
        enqueued_at = now(),
        reason      = EXCLUDED.reason;

  RETURN NULL;
END
$$;

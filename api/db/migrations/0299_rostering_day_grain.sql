-- 0299 · the roster, one day at a time (P3-T00b, carried-forward item 30)
--
-- Phase 2 exposes the roster at MONTH grain and nothing finer: `rostering_projection` is
-- (contract, period, face), and the only day-level answer in the system is the
-- `breakdown` array inside it. Phase 3 needs the day four separate times —
--
--   suggested fill («المقترح», §2.10)   a 12-hour shift suggests 12 for THAT date
--   out_of_roster (§1.2)                 no `work` day covers this date for this contract
--   roster-aware pairing (§2.6)          the pending in-punch's expected shift window
--   T-13 / T-14 (§2.17)                  roster hours by day against actual by day
--
-- — and phase 2's handoff named the danger plainly: without a day-grain read, phase 3
-- writes «a fourth implementation of the override-first precedence». Carried-forward item
-- 22 is what that looks like when it happens: `special-period.ts` and 0204's SQL agree
-- branch for branch today, and nothing in the repository would notice them drifting.
--
-- SO THIS IS NOT A SECOND IMPLEMENTATION. It is the walk itself, unrolled.
-- `rostering_projection_walk` already computes exactly this per day — override first, then
-- the covering segment's `pattern_day`, then `apply_special_period`'s face precedence —
-- and then folds it into `breakdown` on its way to a monthly total. This function calls
-- that function and expands the array. There is no branch here to drift: change the
-- precedence in 0204/0207 and this changes with it, because it has no opinion of its own.
--
-- The cost is that asking for one day computes its month. That is the right trade at this
-- size — phase 2 measured the whole walk at 673 ms for 456 contracts × one month — and the
-- callers want a month anyway: the grid is 456 × 31, suggested fill is a department-day,
-- and the alternative is the drift above.
--
-- `p_absence_reductions` is deliberately NOT a parameter. A reduction is a MONTHLY
-- quantity (FR-ROS-4 takes hours off المطلوب for a month) and has no day to belong to;
-- passing an empty map keeps `required_seconds` here meaning «what this day demanded»,
-- which is the only reading a day-grain caller can use.

CREATE FUNCTION rostering_day(
  p_contract_ids TEXT[],
  p_from         DATE,
  p_to           DATE,
  p_face         TEXT DEFAULT 'payroll'
) RETURNS TABLE (
  employment_contract_id TEXT,
  date                   DATE,
  source                 TEXT,
  day_kind               TEXT,
  pattern_code           TEXT,
  required_seconds       INTEGER,
  roster_seconds         INTEGER,
  boundary_split         BOOLEAN,
  special_period         JSONB
)
LANGUAGE sql STABLE AS $$
WITH periods AS (
  SELECT DISTINCT to_char(g.d, 'YYYY-MM') AS period
    FROM generate_series(p_from::timestamp, p_to::timestamp, INTERVAL '1 day') AS g(d)
),
walked AS (
  SELECT w.employment_contract_id, w.breakdown
    FROM rostering_projection_walk(
           p_contract_ids,
           ARRAY(SELECT period FROM periods),
           '{}'::jsonb
         ) AS w
   WHERE w.face = p_face
)
SELECT w.employment_contract_id,
       (e ->> 'date')::date              AS date,
       e ->> 'source'                    AS source,
       e ->> 'day_kind'                  AS day_kind,
       e ->> 'pattern_code'              AS pattern_code,
       (e ->> 'required_seconds')::int   AS required_seconds,
       (e ->> 'roster_seconds')::int     AS roster_seconds,
       COALESCE((e ->> 'boundary_split')::boolean, false) AS boundary_split,
       NULLIF(e -> 'special_period', 'null'::jsonb)       AS special_period
  FROM walked w
  CROSS JOIN LATERAL jsonb_array_elements(w.breakdown) AS e
 WHERE (e ->> 'date')::date BETWEEN p_from AND p_to
$$;

COMMENT ON FUNCTION rostering_day(TEXT[], DATE, DATE, TEXT) IS
  'The roster at day grain, for phase 3''s suggested fill, out_of_roster, roster-aware '
  'pairing and T-13/T-14. It is `rostering_projection_walk` with its breakdown expanded — '
  'not a reimplementation of the override-first precedence, which is the fourth copy '
  'carried-forward item 30 exists to prevent. `source = ''none''` means no segment and no '
  'override covers the date for that contract; `day_kind` is NULL with it.';

-- Two derivations every caller would otherwise write for itself, written once. Both are
-- the reason the function above exists, so both live beside it.

CREATE FUNCTION rostering_out_of_roster(p_contract_id TEXT, p_date DATE) RETURNS BOOLEAN
  LANGUAGE sql STABLE AS $$
    SELECT NOT EXISTS (
      SELECT 1 FROM rostering_day(ARRAY[p_contract_id], p_date, p_date)
       WHERE day_kind = 'work'
    )
$$;

COMMENT ON FUNCTION rostering_out_of_roster(TEXT, DATE) IS
  'FR-ATT-6 / spec §1.2: TRUE when no `work` day of this contract''s roster covers this '
  'date — a rest day, a public holiday, or a date with no assignment at all. It is a '
  'POSITIVE fact about the roster, not an absence of information: attendance on such a day '
  'is captured and visible, and becomes payable hours only when a supervisor accepts it '
  '(out_of_roster_accepted_by, §5.3.8).';

CREATE FUNCTION rostering_suggested_seconds(p_contract_id TEXT, p_date DATE) RETURNS INTEGER
  LANGUAGE sql STABLE AS $$
    SELECT roster_seconds
      FROM rostering_day(ARRAY[p_contract_id], p_date, p_date)
     WHERE day_kind = 'work'
     LIMIT 1
$$;

COMMENT ON FUNCTION rostering_suggested_seconds(TEXT, DATE) IS
  '«المقترح» (§2.10, requirements §3.2): what the roster says this contract''s day is — a '
  '12-hour worker gets 12, an 8-hour worker 8, NULL on a rest day or a public holiday so '
  'that «no suggestion» and «suggested zero» stay different answers. It reads '
  'roster_seconds, not required_seconds, because a public holiday leaves المطلوب while the '
  'pattern still demanded the day (PRD-INV-22) — and a suggestion is about the SHIFT.';

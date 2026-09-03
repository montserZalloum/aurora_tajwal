-- 0204 · the rostering projections' refresh — the walk, as one set-oriented SQL pass
--
-- PRD §3.2.3 (v1.1), phase-2 spec §2.4, §7.1, PRD-INV-2, PRD-INV-22. P2-T09.
--
-- 0201's own header promised this arrives in 0202. It did not: 0202 was taken by
-- flip_preview while the tests were being written, 0203 by cycle_definition.name_en while
-- wave 1 landed, so this is 0204 — the correction is recorded in DECISIONS.md (PD-88,
-- PD-93). 0201's sentence stays wrong (migrations are never edited once merged,
-- CONVENTIONS §3) and this comment is where the true story lives instead.
--
-- WHAT LIVES HERE. `rostering_projection_walk(contract_ids, periods, absence_reductions)`
-- is a set-returning SQL function holding THE WALK (spec §2.4) for every (contract, period,
-- face) the caller names, in ONE query plan — a `generate_series` of employed dates per
-- contract-period, LEFT JOINed to `transition_day_override` (read FIRST, per date) and to
-- the covering `pattern_assignment` + `pattern_day` (read second), with a LATERAL join
-- resolving the `special_period_adjustment` in force per day. `api/src/operations/rostering/
-- projections/refresh.ts` (TypeScript, P2-T09) is the only caller: it sets the transaction-
-- local `tajwal.projection_refresh` flag 0201's trigger demands, issues ONE literal
-- `INSERT INTO rostering_projection ... SELECT ... FROM rostering_projection_walk(...)
-- ON CONFLICT ... DO UPDATE`, and resets the flag — the INSERT text itself lives in
-- TypeScript (not wrapped inside this function) because it is the statement whose SHAPE
-- 0201's guard trigger fires on, and `invariants/inv-02-refresh-requires-tx.spec.ts` counts
-- it by watching the literal SQL text handed to the transaction's own `query()`.
--
-- WHY ONE FUNCTION AND NOT A LOOP. spec §7.1: 456 contracts × 31 days is 14,136 day
-- resolutions, and the budget is under 2 s. A TypeScript loop issuing one query per
-- contract — or per day — could not meet it; a single query whose plan touches
-- `pattern_day`, `transition_day_override` and `special_period_adjustment` once each,
-- joined by index, can. This is 0201's own promise, kept: "not a row-by-row loop in
-- TypeScript, and not one query per contract."
--
-- THE WALK, TRANSLATED FROM spec §2.4's PSEUDOCODE INTO SQL, PER (contract, period, face,
-- date):
--   1. `transition_day_override` — read FIRST. If a row exists for this date, its own
--      `seconds` (adjusted by the special period in force, resolved against its INCOMING
--      pattern's site/department — the crew the man is joining) is what BOTH quantities
--      take, whatever its own `day_kind`. There is no PH branch for an override day: the
--      day is a fact the flip decided, not a pattern day being interpreted.
--   2. Otherwise the covering `pattern_assignment`'s `pattern_day` for that date. `rest`
--      contributes 0 to both. `public_holiday` contributes 0 to `required` (a PH day
--      demands nothing of the employee) and the special-period-adjusted pattern seconds to
--      `roster` (PRD-INV-22 — the pattern still demanded that day, at its own hours).
--      `work` contributes the same special-period-adjusted seconds to both.
--   3. No segment covers the date: both quantities are 0, `source = 'none'` — a real
--      answer ("no roster was ever filed for this employed day"), not a missing row.
-- `ph_adjacent_absence_reduction` (FR-ROS-4) is subtracted from `required_seconds` ONLY,
-- once per (contract, period, face), via the `p_absence_reductions` JSONB map the caller
-- builds from `AbsenceSource` (phase 2: `NoAbsences`, always 0) — floored at 0 so a future
-- absence source can never push a stored duration negative.
--
-- A CONTRACT-MONTH ALWAYS HAS AN ANSWER, EVEN WHEN IT IS ZERO (0201's own promise for this
-- table): a `LEFT JOIN LATERAL generate_series(...) ON true` keeps the (contract, period,
-- face) row even when the employed range inside the period is empty, with `employed_days =
-- 0` and `breakdown = '[]'`, rather than silently omitting the row.

CREATE FUNCTION rostering_projection_walk(
  p_contract_ids       TEXT[],
  p_periods            TEXT[],
  p_absence_reductions JSONB DEFAULT '{}'::jsonb
) RETURNS TABLE (
  employment_contract_id TEXT,
  period                 CHAR(7),
  face                   TEXT,
  required_seconds       INTEGER,
  roster_seconds         INTEGER,
  employed_days          INTEGER,
  breakdown              JSONB,
  inputs_hash            TEXT
)
LANGUAGE sql STABLE AS $$
WITH contracts AS (
  SELECT ec.id AS employment_contract_id, ec.legal_entity_id, ec.site_id,
         ec.work_package_id, ec.effective_from, ec.effective_to
    FROM employment_contract ec
   WHERE ec.id = ANY (p_contract_ids)
),
-- FR-BIL-9: an employment contract's commercial contract is its work package's, falling
-- back to the client's live one. Only the BILLING FACE resolution needs it (PD-62).
billing AS (
  SELECT c.employment_contract_id,
         COALESCE(cc.special_period_billing_face, fallback.special_period_billing_face,
                   'accept_adjustment') AS billing_face
    FROM contracts c
    LEFT JOIN work_package wp ON wp.id = c.work_package_id
    LEFT JOIN commercial_contract cc ON cc.id = wp.commercial_contract_id
    LEFT JOIN site s ON s.id = c.site_id
    LEFT JOIN LATERAL (
      SELECT lc.special_period_billing_face
        FROM commercial_contract lc
       WHERE lc.client_id = s.client_id
       ORDER BY (lc.valid_to IS NULL) DESC, lc.valid_from DESC
       LIMIT 1
    ) AS fallback ON wp.commercial_contract_id IS NULL
),
targets AS (
  SELECT c.employment_contract_id, c.legal_entity_id, c.effective_from, c.effective_to,
         b.billing_face, per.period, fc.face
    FROM contracts c
    JOIN billing b ON b.employment_contract_id = c.employment_contract_id
    CROSS JOIN unnest(p_periods) AS per(period)
    CROSS JOIN (VALUES ('payroll'), ('billing')) AS fc(face)
),
dates AS (
  SELECT t.employment_contract_id, t.legal_entity_id, t.billing_face, t.period, t.face,
         gs.d::date AS date
    FROM targets t
    LEFT JOIN LATERAL generate_series(
      GREATEST((t.period || '-01')::date, t.effective_from),
      LEAST(
        ((t.period || '-01')::date + INTERVAL '1 month' - INTERVAL '1 day')::date,
        COALESCE(t.effective_to - 1,
                 ((t.period || '-01')::date + INTERVAL '1 month' - INTERVAL '1 day')::date)
      ),
      INTERVAL '1 day'
    ) AS gs(d) ON true
),
overrides AS (
  SELECT tdo.employment_contract_id, tdo.date, tdo.seconds, tdo.day_kind,
         tdo.incoming_pattern_id, rp.scope_site_id, rp.scope_department_id
    FROM transition_day_override tdo
    JOIN roster_pattern rp ON rp.id = tdo.incoming_pattern_id
   WHERE tdo.employment_contract_id = ANY (p_contract_ids)
),
segments AS (
  SELECT pa.employment_contract_id, pa.valid_from, pa.valid_to, pa.roster_pattern_id,
         rp.code AS pattern_code, rp.scope_site_id, rp.scope_department_id
    FROM pattern_assignment pa
    JOIN roster_pattern rp ON rp.id = pa.roster_pattern_id
   WHERE pa.employment_contract_id = ANY (p_contract_ids)
),
-- The order this CTE joins in IS the order the walk reads in (spec §2.4 step 1 before
-- step 2): the segment/pattern_day join is only ever consulted when no override matched.
resolved AS (
  SELECT
    d.employment_contract_id, d.legal_entity_id, d.billing_face, d.period, d.face, d.date,
    ov.seconds              AS ovr_seconds,
    ov.day_kind              AS ovr_day_kind,
    ov.incoming_pattern_id   AS ovr_pattern_id,
    ov.scope_site_id         AS ovr_site_id,
    ov.scope_department_id   AS ovr_dept_id,
    seg.roster_pattern_id    AS seg_pattern_id,
    seg.pattern_code         AS seg_pattern_code,
    seg.scope_site_id        AS seg_site_id,
    seg.scope_department_id  AS seg_dept_id,
    pd.day_kind               AS pd_day_kind,
    pd.seconds                AS pd_seconds,
    COALESCE(pd.boundary_split, false) AS pd_boundary_split
  FROM dates d
  LEFT JOIN overrides ov
    ON ov.employment_contract_id = d.employment_contract_id AND ov.date = d.date
  LEFT JOIN segments seg
    ON ov.employment_contract_id IS NULL
   AND seg.employment_contract_id = d.employment_contract_id
   AND seg.valid_from <= d.date AND (seg.valid_to IS NULL OR d.date < seg.valid_to)
  LEFT JOIN pattern_day pd
    ON pd.roster_pattern_id = seg.roster_pattern_id AND pd.date = d.date
),
scoped AS (
  SELECT r.*,
         COALESCE(r.ovr_pattern_id, r.seg_pattern_id) AS resolved_pattern_id,
         COALESCE(r.ovr_site_id, r.seg_site_id)       AS resolved_site_id,
         COALESCE(r.ovr_dept_id, r.seg_dept_id)       AS resolved_dept_id
    FROM resolved r
),
with_client AS (
  SELECT s.*, site.client_id AS resolved_client_id
    FROM scoped s
    LEFT JOIN site ON site.id = s.resolved_site_id
),
-- apply_special_period's window lookup (spec §2.4 step 4), scoped by the caller's own SQL
-- (special-period.ts's own comment: the LOOKUP is the caller's, the FACE PRECEDENCE below
-- mirrors applySpecialPeriod()/resolveFace() in api/src/operations/rostering/
-- special-period.ts exactly, kept in one place conceptually even though this is its SQL
-- twin — PD-83's trigger is what makes "at most one" true across scope_kind/scope_ref/
-- pattern; the ORDER BY here is the same "first match wins" tie-break windowInForce() uses,
-- read as most-specific-scope-first so the same precedence holds if the trigger's guarantee
-- is ever violated.
windowed AS (
  SELECT wc.*,
         win.id                   AS win_id,
         win.name_ar               AS win_name_ar,
         win.adjust_kind            AS win_adjust_kind,
         win.adjust_value           AS win_adjust_value,
         win.billing_adjust_kind    AS win_billing_adjust_kind,
         win.billing_adjust_value   AS win_billing_adjust_value
    FROM with_client wc
    LEFT JOIN LATERAL (
      SELECT spa.*
        FROM special_period_adjustment spa
       WHERE spa.archived_at IS NULL
         AND wc.resolved_pattern_id IS NOT NULL
         AND spa.valid_from <= wc.date AND wc.date < spa.valid_to
         AND (spa.roster_pattern_id IS NULL OR spa.roster_pattern_id = wc.resolved_pattern_id)
         AND (
              (spa.scope_kind = 'legal_entity' AND spa.scope_ref = wc.legal_entity_id)
           OR (spa.scope_kind = 'client'       AND spa.scope_ref = wc.resolved_client_id)
           OR (spa.scope_kind = 'site'         AND spa.scope_ref = wc.resolved_site_id)
           OR (spa.scope_kind = 'department'   AND spa.scope_ref = wc.resolved_dept_id)
         )
       ORDER BY (spa.roster_pattern_id IS NOT NULL) DESC,
                CASE spa.scope_kind
                  WHEN 'department'   THEN 1
                  WHEN 'site'         THEN 2
                  WHEN 'client'       THEN 3
                  ELSE 4
                END
       LIMIT 1
    ) AS win ON true
),
-- PD-62 / resolveFace(): payroll always resolves to the window's own pair; billing prefers
-- the window's own billing_* override, then falls through to the contract's
-- special_period_billing_face ('bill_original' = no adjustment on this face).
computed AS (
  SELECT
    w.employment_contract_id, w.period, w.face, w.date,
    CASE
      WHEN w.ovr_seconds IS NOT NULL THEN 'override'
      WHEN w.seg_pattern_id IS NOT NULL THEN 'segment'
      ELSE 'none'
    END AS source,
    CASE
      WHEN w.ovr_seconds IS NOT NULL THEN w.ovr_day_kind
      WHEN w.seg_pattern_id IS NOT NULL THEN w.pd_day_kind
      ELSE NULL
    END AS day_kind,
    CASE
      WHEN w.ovr_seconds IS NULL AND w.seg_pattern_id IS NOT NULL THEN w.seg_pattern_code
      ELSE NULL
    END AS pattern_code,
    CASE
      WHEN w.ovr_seconds IS NULL AND w.seg_pattern_id IS NOT NULL THEN w.pd_boundary_split
      ELSE false
    END AS boundary_split,
    CASE
      WHEN w.ovr_seconds IS NOT NULL THEN w.ovr_seconds
      WHEN w.seg_pattern_id IS NOT NULL AND w.pd_day_kind IN ('work', 'public_holiday')
        THEN w.pd_seconds
      ELSE 0
    END AS base_seconds,
    w.pd_day_kind,
    CASE
      WHEN w.win_id IS NULL THEN NULL
      WHEN w.face = 'payroll' THEN w.win_adjust_kind
      WHEN w.win_billing_adjust_kind IS NOT NULL THEN w.win_billing_adjust_kind
      WHEN w.billing_face = 'bill_original' THEN NULL
      ELSE w.win_adjust_kind
    END AS resolved_adjust_kind,
    CASE
      WHEN w.win_id IS NULL THEN NULL
      WHEN w.face = 'payroll' THEN w.win_adjust_value
      WHEN w.win_billing_adjust_kind IS NOT NULL THEN w.win_billing_adjust_value
      WHEN w.billing_face = 'bill_original' THEN NULL
      ELSE w.win_adjust_value
    END AS resolved_adjust_value,
    w.win_id, w.win_name_ar
  FROM windowed w
),
-- The two quantities (PRD-INV-22). Identical on every day except a segment's own
-- public_holiday: required leaves it (spec §2.4: "PH days leave المطلوب"); roster takes
-- the day's own pattern seconds, special-period-adjusted, because "the pattern still
-- demanded it" (BR-6a). apply_special_period's arithmetic (Hours.scale, money.ts) is
-- TRUNC-toward-zero on a ratio and an exact multiply on an explicit-hours value; this SQL
-- mirrors both exactly (`trunc()`/`round()` below are on already-exact NUMERIC(10,4) values).
final AS (
  SELECT c.*,
    CASE
      WHEN c.source = 'segment' AND c.day_kind IN ('rest', 'public_holiday') THEN 0
      WHEN c.source = 'none' THEN 0
      WHEN c.resolved_adjust_kind IS NULL THEN c.base_seconds
      WHEN c.resolved_adjust_kind = 'ratio' THEN trunc(c.base_seconds * c.resolved_adjust_value)::int
      ELSE trunc(c.resolved_adjust_value * 3600)::int
    END AS required_seconds,
    CASE
      WHEN c.source = 'segment' AND c.day_kind = 'rest' THEN 0
      WHEN c.source = 'none' THEN 0
      WHEN c.resolved_adjust_kind IS NULL THEN c.base_seconds
      WHEN c.resolved_adjust_kind = 'ratio' THEN trunc(c.base_seconds * c.resolved_adjust_value)::int
      ELSE trunc(c.resolved_adjust_value * 3600)::int
    END AS roster_seconds,
    CASE
      WHEN c.resolved_adjust_kind IS NULL THEN NULL
      WHEN c.source = 'none' THEN NULL
      WHEN c.source = 'segment' AND c.day_kind = 'rest' THEN NULL
      ELSE jsonb_build_object(
             'id', c.win_id, 'name_ar', c.win_name_ar,
             'adjust_kind', c.resolved_adjust_kind,
             'adjust_value', c.resolved_adjust_value::text,
             'face', c.face
           )
    END AS special_period
  FROM computed c
),
breakdown_rows AS (
  SELECT
    employment_contract_id, period, face, date, required_seconds, roster_seconds,
    jsonb_build_object(
      'date', to_char(date, 'YYYY-MM-DD'),
      'source', source,
      'pattern_code', pattern_code,
      'day_kind', day_kind,
      'required_seconds', required_seconds,
      'roster_seconds', roster_seconds,
      'special_period', special_period,
      'boundary_split', boundary_split
    ) AS entry
  FROM final
),
aggregated AS (
  SELECT
    t.employment_contract_id, t.period, t.face,
    COALESCE(sum(b.required_seconds) FILTER (WHERE b.date IS NOT NULL), 0)::int AS required_total,
    COALESCE(sum(b.roster_seconds) FILTER (WHERE b.date IS NOT NULL), 0)::int   AS roster_total,
    COALESCE(count(*) FILTER (WHERE b.date IS NOT NULL), 0)::int               AS employed_days,
    COALESCE(jsonb_agg(b.entry ORDER BY b.date) FILTER (WHERE b.date IS NOT NULL), '[]'::jsonb)
      AS breakdown
  FROM targets t
  LEFT JOIN breakdown_rows b
    ON b.employment_contract_id = t.employment_contract_id
   AND b.period = t.period AND b.face = t.face
  GROUP BY t.employment_contract_id, t.period, t.face
)
SELECT
  a.employment_contract_id,
  a.period::char(7),
  a.face,
  GREATEST(
    0,
    a.required_total - COALESCE((p_absence_reductions ->> a.employment_contract_id)::int, 0)
  ) AS required_seconds,
  a.roster_total AS roster_seconds,
  a.employed_days,
  a.breakdown,
  md5(a.breakdown::text || ':' || a.employment_contract_id || ':' || a.period || ':' || a.face)
    AS inputs_hash
FROM aggregated a
$$;

COMMENT ON FUNCTION rostering_projection_walk(TEXT[], TEXT[], JSONB) IS
  'THE WALK (spec §2.4), as one set-oriented pass: transition_day_override read first, the '
  'covering pattern_assignment''s pattern_day second, apply_special_period''s face '
  'precedence (PD-62) third, per employed date. Returns one row per (contract, period, '
  'face) even when employed_days is 0 (0201: "a contract-month always HAS an answer"). '
  'Called ONLY from api/src/operations/rostering/projections/refresh.ts, which wraps the '
  'literal INSERT INTO rostering_projection ... FROM this function with the '
  'tajwal.projection_refresh guard (PRD-INV-2 mechanism 1).';

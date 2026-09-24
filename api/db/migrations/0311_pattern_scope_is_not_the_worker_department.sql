-- 0311 · a pattern's department is a SCOPE, a worker's department is a FACT (Q-28, PD-503, PD-505)
--
-- PD-503 settles what `roster_pattern.scope_department_id = NULL` means: SITE-WIDE — a
-- pattern every department of its site may use (R-2's «كل أقسام الموقع», the seed's Phosphate
-- plans whose crews span departments). Three database objects still read the pattern's
-- department as if it were the worker's, and with site-wide patterns in use that is wrong:
--
-- 1. `rostering_projection_walk` (0297) matched a DEPARTMENT-scoped special period against
--    the pattern's department (`COALESCE(ovr_dept_id, seg_dept_id)`). A worker of الصيانة
--    on a site-wide pattern never received الصيانة's Ramadan hours, and a worker of another
--    department lent a الصيانة pattern did. The department is now the worker's own — the
--    employment contract's, which `pattern_assignment_contract_guard` already forces every
--    segment to carry («one contract, one department, one roster»). The function is replaced
--    whole for 0297's reason (one `LANGUAGE sql` statement, no smaller unit); the body is
--    0297's with the contract's `department_id` carried through `contracts → targets →
--    dates → resolved` and `resolved_dept_id` read from it. Nothing else moves: same
--    signature, same return table, same breakdown, so `refresh.ts` and 0299's
--    `rostering_day()` are untouched.
--
-- 2. `rostering_enqueue_from_special_period` (0309) dirtied the (contract, period) pairs of
--    a department window by the same pattern department. It now reads the segment's own
--    `department_id` — the same fact, so the queue and the walk agree on who is affected.
--
-- 3. `pattern_assignment_matches_contract` (0200) checked the segment's department against
--    the contract but never the PATTERN against either: R-5 filtered its picker and nothing
--    stopped an API call, a flip or a seed from filing a worker under another site's pattern
--    or another department's. It now refuses a pattern of another site and a department
--    pattern of another department; a site-wide pattern fits every department of its site.
--    The trigger fires on INSERT and on UPDATE OF the identifying columns only, so rows
--    already stored are not re-judged — closing or splitting a legacy segment still works.
--
-- Last, the pairs whose المطلوب the first fix changes are queued for refresh: every
-- (contract, period) under a live department window where the segment's department and the
-- pattern's department disagree — the only rows the old and the new lookup can answer
-- differently.

CREATE OR REPLACE FUNCTION rostering_projection_walk(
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
  SELECT ec.id AS employment_contract_id, ec.legal_entity_id, ec.site_id, ec.department_id,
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
  SELECT c.employment_contract_id, c.legal_entity_id, c.department_id, c.effective_from, c.effective_to,
         b.billing_face, per.period, fc.face
    FROM contracts c
    JOIN billing b ON b.employment_contract_id = c.employment_contract_id
    CROSS JOIN unnest(p_periods) AS per(period)
    CROSS JOIN (VALUES ('payroll'), ('billing')) AS fc(face)
),
dates AS (
  SELECT t.employment_contract_id, t.legal_entity_id, t.department_id, t.billing_face, t.period, t.face,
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
         tdo.outgoing_seconds, tdo.incoming_seconds,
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
    d.department_id          AS worker_dept_id,
    ov.seconds              AS ovr_seconds,
    ov.day_kind              AS ovr_day_kind,
    ov.outgoing_seconds      AS ovr_outgoing_seconds,
    ov.incoming_seconds      AS ovr_incoming_seconds,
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
         r.worker_dept_id                              AS resolved_dept_id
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
      WHEN w.ovr_seconds IS NOT NULL
        THEN w.ovr_outgoing_seconds > 0 AND w.ovr_incoming_seconds > 0
      WHEN w.seg_pattern_id IS NOT NULL THEN w.pd_boundary_split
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
    a.required_total
      - COALESCE((p_absence_reductions ->> (a.employment_contract_id || ':' || a.period))::int, 0)
  ) AS required_seconds,
  a.roster_total AS roster_seconds,
  a.employed_days,
  a.breakdown,
  md5(a.breakdown::text || ':' || a.employment_contract_id || ':' || a.period || ':' || a.face)
    AS inputs_hash
FROM aggregated a
$$;


CREATE OR REPLACE FUNCTION pattern_assignment_matches_contract() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  contract_person     TEXT;
  contract_department TEXT;
  contract_site       TEXT;
  pattern_person      TEXT;
  pattern_site        TEXT;
  pattern_department  TEXT;
BEGIN
  SELECT person_id, department_id, site_id INTO contract_person, contract_department, contract_site
    FROM employment_contract WHERE id = NEW.employment_contract_id;

  IF contract_person IS NULL THEN
    RAISE EXCEPTION 'employment contract % does not exist', NEW.employment_contract_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF NEW.person_id <> contract_person THEN
    RAISE EXCEPTION
      'assignment names person % but contract % belongs to person % (FR-ROS-3c)',
      NEW.person_id, NEW.employment_contract_id, contract_person
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW.department_id IS DISTINCT FROM contract_department THEN
    RAISE EXCEPTION
      'assignment names department % but contract % belongs to department % '
      '(third meeting §3.1: one contract, one department, one roster)',
      COALESCE(NEW.department_id, '∅'), NEW.employment_contract_id,
      COALESCE(contract_department, '∅')
      USING ERRCODE = 'restrict_violation';
  END IF;

  SELECT person_id, scope_site_id, scope_department_id
    INTO pattern_person, pattern_site, pattern_department
    FROM roster_pattern WHERE id = NEW.roster_pattern_id;
  IF pattern_person IS NOT NULL AND pattern_person <> NEW.person_id THEN
    RAISE EXCEPTION
      'pattern % is personal to % and cannot be assigned to % (case B4)',
      NEW.roster_pattern_id, pattern_person, NEW.person_id
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF pattern_site IS DISTINCT FROM contract_site
     OR (pattern_department IS NOT NULL AND pattern_department IS DISTINCT FROM NEW.department_id) THEN
    RAISE EXCEPTION
      'pattern % (site %, department %) does not fit contract % (site %, department %) (PD-503 pattern scope)',
      NEW.roster_pattern_id, pattern_site, COALESCE(pattern_department, 'site-wide'),
      NEW.employment_contract_id, contract_site, COALESCE(NEW.department_id, '∅')
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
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
       OR (w.scope_kind = 'department' AND a.department_id = w.scope_ref))
   ORDER BY 1, 2
  ON CONFLICT (employment_contract_id, period) DO UPDATE
    SET generation  = rostering_projection_refresh_queue.generation + 1,
        enqueued_at = now(),
        reason      = EXCLUDED.reason;

  RETURN NULL;
END
$$;

-- The pairs the walk's corrected lookup answers differently: a live department window over a
-- segment whose own department and pattern department disagree (either side of the window).
INSERT INTO rostering_projection_refresh_queue (employment_contract_id, period, reason)
SELECT DISTINCT a.employment_contract_id, m.period, 'special_period_adjustment'
  FROM special_period_adjustment w
  JOIN pattern_assignment a
    ON daterange(a.valid_from, a.valid_to, '[)') && daterange(w.valid_from, w.valid_to, '[)')
  JOIN roster_pattern p ON p.id = a.roster_pattern_id
  CROSS JOIN LATERAL months_in_range(
    GREATEST(a.valid_from, w.valid_from),
    LEAST(COALESCE(a.valid_to - 1, DATE '2100-12-31'), w.valid_to - 1)
  ) AS m(period)
 WHERE w.archived_at IS NULL
   AND w.scope_kind = 'department'
   AND (w.roster_pattern_id IS NULL OR w.roster_pattern_id = p.id)
   AND (a.department_id = w.scope_ref OR p.scope_department_id = w.scope_ref)
   AND a.department_id IS DISTINCT FROM p.scope_department_id
 ORDER BY 1, 2
ON CONFLICT (employment_contract_id, period) DO UPDATE
  SET generation  = rostering_projection_refresh_queue.generation + 1,
      enqueued_at = now(),
      reason      = EXCLUDED.reason;

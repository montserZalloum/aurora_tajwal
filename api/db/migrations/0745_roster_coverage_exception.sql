-- 0745 · the temporary roster coverage exception (استثناء تغطية مؤقت)
--
-- THE CASE. A 12-hour worker's paired colleague is absent. Instead of bringing a reserve,
-- the worker covers both shifts — about 24 hours straight — then takes a compensating rest
-- on a shift he was rostered to work, and returns to his own rotation. The client's rule:
-- this is a REDISTRIBUTION of the hours the roster already asks of him, not overtime and
-- not a pattern change. `12 + 12 → 24 + 0`.
--
-- WHY NOT THE FLIP. `flip_event` (0200) moves a contract onto another pattern from a date
-- onward, open-ended, and forward-only. Expressing this case with it takes two chained
-- flips, cannot be entered after the shift has happened, and names nobody who was absent.
-- The flip stays exactly as it is — it is the right tool for a permanent move.
--
-- WHAT THIS ADDS.
--
--   roster_coverage_exception       one governed request per covering contract over a
--                                   BOUNDED window (≤ 31 days): requester, approver,
--                                   reason, status, the absent colleague and covered shift
--                                   for traceability, and the window's before/after totals.
--   roster_coverage_exception_day   one row per date of the window: the BASELINE the roster
--                                   demanded (copied from `rostering_day()` at request time)
--                                   and the REPLACEMENT day — work with its seconds and its
--                                   own shift window, or rest.
--
-- THE INVARIANT, AT THE SCHEMA: `baseline_seconds = proposed_seconds` on the header (a
-- CHECK), and a deferred constraint trigger proving both totals are the sums of the day rows
-- and that the day rows are exactly the window. A request that would add or remove required
-- hours is not a coverage exception — that is overtime — and cannot be stored as one.
--
-- WHERE IT IS READ. `rostering_day_overrides()` below is the day-level override LAYER, and
-- it is the ONE place its precedence lives:
--
--   1. an APPROVED coverage exception day      source = 'coverage_exception'
--   2. the flip's transition day               source = 'override'
--   3. (the walk) the covering segment's pattern_day
--   4. (the walk) no roster                    source = 'none'
--
-- `rostering_projection_walk` (replaced below, 0311's body with only its override CTE and
-- two CASE arms changed) reads it — and therefore `rostering_day()`, المطلوب, suggested
-- fill, out_of_roster, classification and payroll all see the exception. The pairing
-- station's window lookup (`rostering_shift_windows`, new) reads the SAME function, so a
-- 24-hour coverage day pairs against a 24-hour window instead of the segment's 12.
--
-- A coverage exception never writes `pattern_assignment`, `pattern_day`, the cycle or its
-- crew offset: when the window ends, the walk falls straight back to the segment, whose
-- dated `pattern_day` rows never moved — the return to the original rotation is automatic.
-- Only `approved` rows are read; `pending`, `rejected`, `cancelled` and `revoked` ones are
-- history.

CREATE TABLE roster_coverage_exception (
  id                            TEXT PRIMARY KEY,
  legal_entity_id               TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  employment_contract_id        TEXT NOT NULL REFERENCES employment_contract(id),
  person_id                     TEXT NOT NULL REFERENCES person(id),
  department_id                 TEXT REFERENCES department(id),
  from_date                     DATE NOT NULL,
  to_date                       DATE NOT NULL,
  status                        TEXT NOT NULL DEFAULT 'pending'
                                  CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'revoked', 'invalidated')),
  reason                        TEXT NOT NULL,
  absent_employment_contract_id TEXT REFERENCES employment_contract(id),
  absent_person_id              TEXT REFERENCES person(id),
  covered_shift_type_id         TEXT REFERENCES shift_type(id),
  covered_position              TEXT,
  baseline_seconds              INTEGER NOT NULL,
  proposed_seconds              INTEGER NOT NULL,
  baseline_hash                 TEXT NOT NULL,
  requested_by                  TEXT NOT NULL,
  requested_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by                    TEXT,
  decided_at                    TIMESTAMPTZ,
  decision_note                 TEXT,
  revoked_by                    TEXT,
  revoked_at                    TIMESTAMPTZ,
  revoke_reason                 TEXT,
  invalidated_at                TIMESTAMPTZ,
  invalidation_reason           TEXT,
  CONSTRAINT roster_coverage_exception_reason_present CHECK (btrim(reason) <> ''),
  CONSTRAINT roster_coverage_exception_window
    CHECK (from_date <= to_date AND to_date - from_date <= 30),
  CONSTRAINT roster_coverage_exception_balanced CHECK (baseline_seconds = proposed_seconds),
  CONSTRAINT roster_coverage_exception_absent_is_someone_else
    CHECK (absent_employment_contract_id IS DISTINCT FROM employment_contract_id),
  CONSTRAINT roster_coverage_exception_four_eyes
    CHECK (decided_by IS NULL OR decided_by <> requested_by),
  CONSTRAINT roster_coverage_exception_decision_shape CHECK (
       (status = 'pending'               AND decided_by IS NULL     AND decided_at IS NULL)
    OR (status IN ('approved', 'rejected') AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
    OR (status = 'cancelled'             AND decided_by IS NULL     AND decided_at IS NOT NULL)
    OR (status = 'revoked'               AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
    -- invalidated from pending (never decided) or from approved (decided): either shape.
    OR (status = 'invalidated')
  ),
  CONSTRAINT roster_coverage_exception_invalidation_shape CHECK (
    (status = 'invalidated') = (invalidated_at IS NOT NULL AND invalidation_reason IS NOT NULL
                                AND btrim(invalidation_reason) <> '')
  ),
  CONSTRAINT roster_coverage_exception_revoke_shape CHECK (
    (status = 'revoked') = (revoked_by IS NOT NULL AND revoked_at IS NOT NULL
                            AND revoke_reason IS NOT NULL AND btrim(revoke_reason) <> '')
  )
);

-- One live request per contract-date: two pending requests over the same day would each be
-- balanced against a baseline the other one is about to change.
ALTER TABLE roster_coverage_exception ADD CONSTRAINT roster_coverage_exception_no_overlap
  EXCLUDE USING gist (
    employment_contract_id WITH =,
    daterange(from_date, to_date, '[]') WITH &&
  ) WHERE (status IN ('pending', 'approved'));

CREATE INDEX roster_coverage_exception_contract
  ON roster_coverage_exception (employment_contract_id, from_date DESC);
CREATE INDEX roster_coverage_exception_status
  ON roster_coverage_exception (status, from_date DESC);
CREATE INDEX roster_coverage_exception_absent
  ON roster_coverage_exception (absent_employment_contract_id)
  WHERE absent_employment_contract_id IS NOT NULL;

COMMENT ON TABLE roster_coverage_exception IS
  'A TEMPORARY redistribution of the hours a contract''s roster already demands, over a '
  'bounded window: «24 then a compensating rest, then back to the rotation». Governed: '
  'requested, then approved by a DIFFERENT user; only approved rows reach the roster '
  '(rostering_day_overrides). Not a pattern change (flip_event) and not overtime '
  '(overtime_authorization): the CHECK below refuses any request whose window total moves.';
COMMENT ON COLUMN roster_coverage_exception.baseline_seconds IS
  'Σ the window''s required seconds as rostering_day() answered at request time — the '
  'roster WITHOUT this exception. Equal to proposed_seconds by CHECK: the core invariant.';
COMMENT ON COLUMN roster_coverage_exception.baseline_hash IS
  'md5 of the per-day baseline. Approve recomputes it and refuses (409 PreviewStale) when the '
  'underlying roster moved after the request — a balance proved against a roster that no '
  'longer exists proves nothing.';
COMMENT ON COLUMN roster_coverage_exception.invalidation_reason IS
  'Set by the system when the roster UNDER a pending or approved exception changed after it '
  'was proved balanced (a public holiday declared in the window, a special period, a pattern '
  'day edited): the exception leaves the roster, the days are reclassified and reopened, and '
  'a new request against today''s roster is the remedy. Never silently kept.';
COMMENT ON COLUMN roster_coverage_exception.absent_employment_contract_id IS
  'Traceability only: whose shift was covered. The absent colleague''s own attendance and '
  'roster are never touched by this row.';

CREATE TABLE roster_coverage_exception_day (
  coverage_exception_id  TEXT NOT NULL REFERENCES roster_coverage_exception(id),
  legal_entity_id        TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  employment_contract_id TEXT NOT NULL REFERENCES employment_contract(id),
  date                   DATE NOT NULL,
  baseline_source        TEXT NOT NULL CHECK (baseline_source IN ('override', 'segment')),
  baseline_day_kind      TEXT NOT NULL CHECK (baseline_day_kind IN ('work', 'rest')),
  baseline_seconds       INTEGER NOT NULL CHECK (baseline_seconds BETWEEN 0 AND 172800),
  baseline_pattern_code  TEXT,
  day_kind               TEXT NOT NULL CHECK (day_kind IN ('work', 'rest')),
  seconds                INTEGER NOT NULL CHECK (seconds BETWEEN 0 AND 86400),
  window_start           TIME,
  window_end             TIME,
  crosses_midnight       BOOLEAN,
  PRIMARY KEY (coverage_exception_id, date),
  CONSTRAINT roster_coverage_exception_day_rest_is_empty
    CHECK ((day_kind = 'rest') = (seconds = 0)),
  CONSTRAINT roster_coverage_exception_day_baseline_rest_is_empty
    CHECK ((baseline_day_kind = 'rest') = (baseline_seconds = 0)),
  CONSTRAINT roster_coverage_exception_day_window_iff_work CHECK (
    (day_kind = 'work') = (window_start IS NOT NULL AND window_end IS NOT NULL AND crosses_midnight IS NOT NULL)
  ),
  -- The window IS the day's seconds: the same arithmetic shift_type's own nominal CHECK uses
  -- (0200), so a 24-hour day is start = end crossing midnight.
  CONSTRAINT roster_coverage_exception_day_window_matches_seconds CHECK (
    day_kind = 'rest' OR (
      crosses_midnight = (window_end <= window_start)
      AND seconds = CASE WHEN window_end = window_start THEN 86400
                         ELSE shift_offset_seconds(window_start, window_end) END
    )
  )
);

CREATE INDEX roster_coverage_exception_day_contract_date
  ON roster_coverage_exception_day (employment_contract_id, date);

COMMENT ON TABLE roster_coverage_exception_day IS
  'Every date of a coverage exception''s window, before and after. Immutable once written. '
  'Read (for approved headers only) FIRST by rostering_day_overrides().';

-- ------------------------------------------------------------------ the schema's guards

-- The header's lifecycle: inserted pending; pending → approved | rejected | cancelled |
-- invalidated; approved → revoked | invalidated; everything else final. `invalidated` is the
-- system's own transition (the roster under the window moved — a holiday, a special period,
-- a pattern-day edit; see `coverage-exception/revalidate.ts`), never a user's. The identifying columns never change — a
-- different window or a different distribution is a new request.
CREATE FUNCTION roster_coverage_exception_lifecycle() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'a coverage exception is created pending, never %', NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.employment_contract_id, NEW.person_id, NEW.from_date, NEW.to_date, NEW.reason,
      NEW.baseline_seconds, NEW.proposed_seconds, NEW.baseline_hash, NEW.requested_by,
      NEW.requested_at, NEW.legal_entity_id)
     IS DISTINCT FROM
     (OLD.employment_contract_id, OLD.person_id, OLD.from_date, OLD.to_date, OLD.reason,
      OLD.baseline_seconds, OLD.proposed_seconds, OLD.baseline_hash, OLD.requested_by,
      OLD.requested_at, OLD.legal_entity_id) THEN
    RAISE EXCEPTION 'coverage exception % is immutable except for its decision', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending'  AND NEW.status IN ('approved', 'rejected', 'cancelled', 'invalidated'))
    OR (OLD.status = 'approved' AND NEW.status IN ('revoked', 'invalidated'))
  ) THEN
    RAISE EXCEPTION 'coverage exception % cannot move from % to %', OLD.id, OLD.status, NEW.status
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER roster_coverage_exception_lifecycle
  BEFORE INSERT OR UPDATE ON roster_coverage_exception
  FOR EACH ROW EXECUTE FUNCTION roster_coverage_exception_lifecycle();

CREATE FUNCTION roster_coverage_exception_day_immutable() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'roster_coverage_exception_day rows are immutable (exception %, date %)',
    OLD.coverage_exception_id, OLD.date
    USING ERRCODE = 'restrict_violation';
END
$$;

CREATE TRIGGER roster_coverage_exception_day_immutable
  BEFORE UPDATE ON roster_coverage_exception_day
  FOR EACH ROW EXECUTE FUNCTION roster_coverage_exception_day_immutable();

-- The core invariant, proved at COMMIT against the day rows themselves: the days are
-- exactly the window, they belong to the header's contract, and both header totals are
-- their sums. Deferred, because the header and its days are written by separate statements.
CREATE FUNCTION roster_coverage_exception_days_balance() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  -- to_jsonb: the two tables name the header id differently, and plpgsql would refuse a
  -- direct NEW.coverage_exception_id on the header's row type even in the untaken branch.
  target_id TEXT := to_jsonb(NEW) ->> CASE WHEN TG_TABLE_NAME = 'roster_coverage_exception'
                                          THEN 'id' ELSE 'coverage_exception_id' END;
  header    roster_coverage_exception%ROWTYPE;
  day_count INTEGER;
  baseline  BIGINT;
  proposed  BIGINT;
  foreign_rows INTEGER;
BEGIN
  SELECT * INTO header FROM roster_coverage_exception WHERE id = target_id;
  SELECT count(*), COALESCE(sum(baseline_seconds), 0), COALESCE(sum(seconds), 0),
         count(*) FILTER (WHERE employment_contract_id <> header.employment_contract_id
                             OR date < header.from_date OR date > header.to_date)
    INTO day_count, baseline, proposed, foreign_rows
    FROM roster_coverage_exception_day
   WHERE coverage_exception_id = target_id;

  IF foreign_rows > 0 OR day_count <> (header.to_date - header.from_date + 1) THEN
    RAISE EXCEPTION
      'coverage exception % must carry exactly one day row per date of %..% for its own contract',
      target_id, header.from_date, header.to_date
      USING ERRCODE = 'check_violation';
  END IF;
  IF baseline <> header.baseline_seconds OR proposed <> header.proposed_seconds
     OR baseline <> proposed THEN
    RAISE EXCEPTION
      'coverage exception % is unbalanced: before % s, after % s (a coverage exception '
      'redistributes required hours; it never adds or removes them)',
      target_id, baseline, proposed
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER roster_coverage_exception_balance
  AFTER INSERT ON roster_coverage_exception
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION roster_coverage_exception_days_balance();

CREATE CONSTRAINT TRIGGER roster_coverage_exception_day_balance
  AFTER INSERT ON roster_coverage_exception_day
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION roster_coverage_exception_days_balance();

-- The refresh queue: approving (or revoking) changes what the roster says for the window's
-- months, exactly as a transition-day insert does (0201/0309). Pending/rejected/cancelled
-- rows are never read, so their writes dirty nothing.
CREATE FUNCTION rostering_enqueue_from_coverage_exception() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status
     OR NOT (OLD.status = 'approved' OR NEW.status = 'approved') THEN
    RETURN NULL;
  END IF;
  INSERT INTO rostering_projection_refresh_queue (employment_contract_id, period, reason)
  SELECT NEW.employment_contract_id, m.period, 'roster_coverage_exception'
    FROM months_in_range(NEW.from_date, NEW.to_date) AS m(period)
   ORDER BY 2
  ON CONFLICT (employment_contract_id, period) DO UPDATE
    SET generation  = rostering_projection_refresh_queue.generation + 1,
        enqueued_at = now(),
        reason      = EXCLUDED.reason;
  RETURN NULL;
END
$$;

CREATE TRIGGER roster_coverage_exception_enqueue
  AFTER UPDATE OF status ON roster_coverage_exception
  FOR EACH ROW EXECUTE FUNCTION rostering_enqueue_from_coverage_exception();

-- ------------------------------------------------------------ the day override layer

CREATE FUNCTION rostering_day_overrides(p_contract_ids TEXT[])
RETURNS TABLE (
  employment_contract_id TEXT,
  date                   DATE,
  source                 TEXT,
  seconds                INTEGER,
  day_kind               TEXT,
  outgoing_seconds       INTEGER,
  incoming_seconds       INTEGER,
  pattern_id             TEXT,
  pattern_code           TEXT,
  window_start           TIME,
  window_end             TIME,
  crosses_midnight       BOOLEAN,
  coverage_exception_id  TEXT
)
LANGUAGE sql STABLE AS $$
SELECT DISTINCT ON (u.employment_contract_id, u.date)
       u.employment_contract_id, u.date, u.source, u.seconds, u.day_kind,
       u.outgoing_seconds, u.incoming_seconds, u.pattern_id, u.pattern_code,
       u.window_start, u.window_end, u.crosses_midnight, u.coverage_exception_id
  FROM (
    SELECT d.employment_contract_id, d.date, 'coverage_exception'::text AS source,
           d.seconds, d.day_kind, 0 AS outgoing_seconds, 0 AS incoming_seconds,
           NULL::text AS pattern_id, d.baseline_pattern_code AS pattern_code,
           d.window_start, d.window_end, d.crosses_midnight,
           d.coverage_exception_id, 1 AS precedence
      FROM public.roster_coverage_exception_day d
      JOIN public.roster_coverage_exception e ON e.id = d.coverage_exception_id
     WHERE e.status = 'approved'
       AND d.employment_contract_id = ANY (p_contract_ids)
       -- The revalidation's own read: the roster UNDER one exception, without it. A
       -- transaction-local setting, empty everywhere else.
       AND e.id IS DISTINCT FROM NULLIF(current_setting('tajwal.coverage_exception_exclude', true), '')
       -- A day the exception leaves as the roster had it is recorded (for the balance and
       -- the audit) but is not an override: it keeps reading the underlying roster.
       AND (d.day_kind <> d.baseline_day_kind OR d.seconds <> d.baseline_seconds)
    UNION ALL
    SELECT tdo.employment_contract_id, tdo.date, 'override'::text,
           tdo.seconds, tdo.day_kind, tdo.outgoing_seconds, tdo.incoming_seconds,
           tdo.incoming_pattern_id, NULL::text,
           NULL::time, NULL::time, NULL::boolean,
           NULL::text, 2
      FROM public.transition_day_override tdo
     WHERE tdo.employment_contract_id = ANY (p_contract_ids)
  ) AS u
 ORDER BY u.employment_contract_id, u.date, u.precedence
$$;

COMMENT ON FUNCTION rostering_day_overrides(TEXT[]) IS
  'The day-level override layer and its precedence, in ONE place: an approved coverage '
  'exception day that CHANGES the roster, then the flip''s transition day. The projection walk and the pairing '
  'window lookup both read it, so the roster classification judges against and the window '
  'pairing judges against cannot disagree.';

-- ------------------------------------------------ the walk, reading the layer above
--
-- 0311's body verbatim except: the `overrides` CTE reads rostering_day_overrides(), the
-- `resolved` CTE carries the layer's own source and pattern code, and `computed` reports
-- that source (so a coverage day's breakdown entry says 'coverage_exception') and, for a
-- coverage day, the underlying pattern's code. Every other day's breakdown entry — and
-- therefore every other month's inputs_hash — is byte-identical to 0311's.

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
-- 0745: the day-level override LAYER, one function shared with the pairing window lookup
-- (`rostering_shift_windows`): an APPROVED coverage exception day first, the flip's
-- transition day second. A coverage-exception row carries no pattern id, so the special
-- period lookup below never scales it — its seconds are already the effective hours the
-- approver balanced against this same walk's own before-values.
overrides AS (
  SELECT o.employment_contract_id, o.date, o.seconds, o.day_kind,
         o.outgoing_seconds, o.incoming_seconds, o.source AS ovr_source, o.pattern_code,
         o.pattern_id AS incoming_pattern_id, rp.scope_site_id, rp.scope_department_id
    FROM rostering_day_overrides(p_contract_ids) o
    LEFT JOIN roster_pattern rp ON rp.id = o.pattern_id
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
    ov.ovr_source            AS ovr_source,
    ov.pattern_code          AS ovr_pattern_code,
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
      WHEN w.ovr_seconds IS NOT NULL THEN w.ovr_source
      WHEN w.seg_pattern_id IS NOT NULL THEN 'segment'
      ELSE 'none'
    END AS source,
    CASE
      WHEN w.ovr_seconds IS NOT NULL THEN w.ovr_day_kind
      WHEN w.seg_pattern_id IS NOT NULL THEN w.pd_day_kind
      ELSE NULL
    END AS day_kind,
    CASE
      WHEN w.ovr_source = 'coverage_exception' THEN w.ovr_pattern_code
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

-- ------------------------------------------------------------ the pairing window lookup
--
-- `operations/attendance/cleaning/roster-window.ts` used to join pattern_assignment →
-- pattern_day → shift_type by itself, which is why it never saw a transition day. It now
-- reads this function, which asks the same override layer first:
--
--   · an approved coverage exception WORK day → its own window (06:00→06:00 for 24 h);
--   · a coverage exception REST day, or a rest transition day → no window at all;
--   · otherwise → the covering segment's pattern_day shift window, as before (a WORK
--     transition day keeps the segment's shift, which is what pairing always saw).
--
-- Keyed by PERSON as well as contract, because pairing runs before attribution.

CREATE FUNCTION rostering_shift_windows(p_person_ids TEXT[], p_from DATE, p_to DATE)
RETURNS TABLE (
  person_id              TEXT,
  employment_contract_id TEXT,
  date                   DATE,
  window_start           TIME,
  window_end             TIME,
  crosses_midnight       BOOLEAN,
  source                 TEXT
)
LANGUAGE sql STABLE AS $$
WITH contracts AS (
  SELECT ec.id, ec.person_id
    FROM public.employment_contract ec
   WHERE ec.person_id = ANY (p_person_ids)
),
layer AS (
  SELECT o.*
    FROM public.rostering_day_overrides(ARRAY(SELECT id FROM contracts)) o
   WHERE o.date BETWEEN p_from AND p_to
),
segment_windows AS (
  SELECT pa.person_id, pa.employment_contract_id, pd.date,
         st.window_start, st.window_end, st.crosses_midnight
    FROM public.pattern_assignment pa
    JOIN public.pattern_day pd
      ON pd.roster_pattern_id = pa.roster_pattern_id
     AND pd.date BETWEEN p_from AND p_to
    JOIN public.shift_type st ON st.id = pd.shift_type_id
   WHERE pa.person_id = ANY (p_person_ids)
     AND pd.date >= pa.valid_from
     AND (pa.valid_to IS NULL OR pd.date < pa.valid_to)
)
SELECT c.person_id, l.employment_contract_id, l.date,
       l.window_start, l.window_end, l.crosses_midnight, l.source
  FROM layer l
  JOIN contracts c ON c.id = l.employment_contract_id
 WHERE l.source = 'coverage_exception' AND l.day_kind = 'work'
UNION ALL
SELECT s.person_id, s.employment_contract_id, s.date,
       s.window_start, s.window_end, s.crosses_midnight, 'segment'
  FROM segment_windows s
 WHERE NOT EXISTS (
         SELECT 1 FROM layer l
          WHERE l.employment_contract_id = s.employment_contract_id
            AND l.date = s.date
            AND (l.source = 'coverage_exception' OR l.day_kind = 'rest')
       )
$$;

COMMENT ON FUNCTION rostering_shift_windows(TEXT[], DATE, DATE) IS
  'The expected shift window per (person, date) for roster-aware pairing (§2.6), resolved '
  'through rostering_day_overrides() first — the same layer the projection walk reads.';

ALTER FUNCTION rostering_shift_windows(TEXT[], DATE, DATE) SET jit = off;

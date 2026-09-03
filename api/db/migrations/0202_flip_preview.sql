-- 0202 · the flip preview, a verb for what a flip is, and three things writing the
--        tests found wrong in 0200
--
-- Phase-2 spec §2.3 and §4, FR-ROS-6. Thirty specs were written against `spec.md` and
-- `gate.md` before any implementation existed, and the act of writing them turned up five
-- facts about the SCHEMA that were missing or wrong. They arrive here rather than inside a
-- lane's own file because none of them is an implementation choice, and because 0200 is
-- merged: a migration is never edited once applied, and a fix is a new file in the same
-- phase range (CONVENTIONS §3).
--
-- FIRST: THE PREVIEW HAS NOWHERE TO LIVE. `POST /flips?preview=true` returns a
-- `preview_id` valid for thirty minutes, and `POST /flips` takes `{preview_id, reason}` —
-- so the preview must outlive the request that produced it. 0200 stores `preview_report`
-- and `preview_inputs_hash` on `flip_event`, but only AFTER a confirm, which is exactly
-- the wrong side of the transaction. The obvious shortcut is a map in process memory, and
-- it fails in three ways at once: it breaks the moment the API runs on a second instance,
-- it makes expiry a property of the process rather than of the preview, and it makes «a
-- preview belongs to the person who took it» untestable across processes. A table costs
-- one migration and answers all three.
--
-- SECOND: `audit_event.action` HAS NO WORD FOR A FLIP. 0107 made the vocabulary a closed
-- CHECK on purpose — «an open one is a vocabulary in which `suspend`, `suspended` and
-- `suspension` all appear and no report can count them» — and added three verbs for phase
-- 1 by the same argument that applies here. A flip closes one roster segment and opens
-- another for everybody in scope, writes a transition day both projections then read
-- first, and re-opens every approved day it touched. Recording that as an `update` would
-- leave the most consequential act in this module indistinguishable from a corrected
-- spelling — which is word for word why 0107 added `merge`.

-- ------------------------------------------------------ a verb for the flip

ALTER TABLE audit_event DROP CONSTRAINT audit_event_action_check;

ALTER TABLE audit_event ADD CONSTRAINT audit_event_action_check
  CHECK (action IN (
    'create', 'update', 'archive', 'read', 'login', 'logout', 'login_failed',
    'activate', 'fork', 'approve', 'reject', 'apply', 'void', 'export', 'import',
    'merge', 'suspend', 'deactivate', 'flip'));

-- ------------------------------------------------------------- flip_preview

CREATE TABLE flip_preview (
  id                             TEXT PRIMARY KEY,
  legal_entity_id                TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  actor_id                       TEXT NOT NULL,
  scope_kind                     TEXT NOT NULL CHECK (scope_kind IN ('site', 'department', 'contract')),
  scope_ref                      TEXT NOT NULL,
  effective_from                 DATE NOT NULL,
  new_pattern_id                 TEXT NOT NULL REFERENCES roster_pattern(id),
  transition_day_rule_applied    TEXT NOT NULL
                                   CHECK (transition_day_rule_applied IN ('double_shift', 'enforced_rest', 'split_at_handover')),
  cutover_moment                 TIME,
  compensation_allowance_rule_id TEXT,
  report                         JSONB NOT NULL,
  inputs_hash                    TEXT NOT NULL,
  computed_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at                     TIMESTAMPTZ NOT NULL,
  /** Set by the confirm that consumed it. A preview is spent once, like the decision it carries. */
  consumed_at                    TIMESTAMPTZ,
  consumed_by_flip_event_id      TEXT REFERENCES flip_event(id),
  CONSTRAINT flip_preview_expires_after_it_was_taken CHECK (expires_at > computed_at),
  CONSTRAINT flip_preview_consumed_together
    CHECK ((consumed_at IS NULL) = (consumed_by_flip_event_id IS NULL))
);

CREATE INDEX flip_preview_actor ON flip_preview (actor_id, computed_at DESC);
CREATE INDEX flip_preview_expiry ON flip_preview (expires_at) WHERE consumed_at IS NULL;

COMMENT ON TABLE flip_preview IS
  'What the actor SAW, stored before they decide (spec §4, FR-ROS-6). CONVENTIONS §4: no '
  'bulk change without a preview — and a preview the server cannot produce again is a '
  'promise it cannot keep. The confirm compares `inputs_hash` against what it would compute '
  'now and refuses with 409 PreviewStale when the world has moved; a holiday inserted '
  'between the two changes المطلوب, and applying something other than what was previewed is '
  'worse than failing.';
COMMENT ON COLUMN flip_preview.actor_id IS
  'A preview belongs to the person who took it. Another account may take its own — previews '
  'write nothing — but it may not confirm this one, because the decision being recorded is '
  '«I looked at this and said yes» and nobody else looked at it.';
COMMENT ON COLUMN flip_preview.expires_at IS
  'Thirty minutes (spec §4). Not a cache policy: a roster preview half an hour old has had '
  'time to be overtaken by an assignment, a holiday or another flip, and the hash check '
  'catches those it can see while the clock catches the ones it cannot.';

-- A preview is a record of what somebody was shown. It is never edited, and the row that
-- says «this one was confirmed» is written by the confirm — so UPDATE stays granted, and
-- DELETE is not (INV-10): an expired preview is expired, not gone.
REVOKE DELETE, TRUNCATE ON flip_preview FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE DELETE, TRUNCATE ON flip_preview FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON flip_preview TO %I', app);
END
$$;

-- --------------------------- at most one special period per day, actually
--
-- 0200's comment on `special_period_adjustment.roster_pattern_id` claims: «NULL = every
-- pattern in scope. The EXCLUDE COALESCEs it so that an all-patterns window and a
-- per-pattern window over the same days collide rather than both applying.»
--
-- THAT IS NOT WHAT THE CONSTRAINT DOES, and `gates/p2/special-period-window.spec.ts` found
-- it by attempting the violation. The exclusion key is `COALESCE(roster_pattern_id, '')`:
-- an all-patterns row coalesces to `''`, a per-pattern row to its id, the two keys differ,
-- and Postgres accepts both rows happily. The COALESCE only makes two ALL-PATTERNS rows
-- collide with each other — which it does need to do, since `NULL = NULL` is never true and
-- without it even those two would both be accepted.
--
-- So two windows could be in force on one pattern-day, while spec §2.4's
-- `apply_special_period` says «the window in force on `date` … EXCLUDE guarantees at most
-- one» and therefore has NO TIE-BREAK — it was written believing it could never need one.
-- A walk meeting two windows would take whichever the planner returned first, which is a
-- number that is stable, plausible and arbitrary: the shape this project refuses everywhere
-- else (`AmbiguousRuleResolution` halts rather than tie-breaking, for the same reason).
--
-- The refusal is a trigger rather than a wider constraint because «this row's pattern is
-- NULL, so it overlaps every pattern» is not an equality an exclusion operator can express.
-- It is checked on the way in, on both sides, so the order the two rows arrive in does not
-- change the answer.

CREATE FUNCTION special_period_at_most_one_per_day() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  conflicting TEXT;
BEGIN
  IF NEW.archived_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT id INTO conflicting
    FROM special_period_adjustment other
   WHERE other.id <> NEW.id
     AND other.archived_at IS NULL
     AND other.scope_kind = NEW.scope_kind
     AND other.scope_ref = NEW.scope_ref
     -- One of the two covers every pattern in the scope, or they name the same one.
     AND (other.roster_pattern_id IS NULL
          OR NEW.roster_pattern_id IS NULL
          OR other.roster_pattern_id = NEW.roster_pattern_id)
     AND daterange(other.valid_from, other.valid_to, '[)')
         && daterange(NEW.valid_from, NEW.valid_to, '[)')
   LIMIT 1;

  IF conflicting IS NOT NULL THEN
    RAISE EXCEPTION
      'special period % overlaps % on the same scope and pattern (FR-ROS-5a); '
      'المطلوب is derived from the ONE window in force on a day, and two would make it '
      'whichever the planner returned first',
      NEW.id, conflicting
      USING ERRCODE = 'exclusion_violation';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER special_period_adjustment_one_per_day
  BEFORE INSERT OR UPDATE OF scope_kind, scope_ref, roster_pattern_id, valid_from, valid_to, archived_at
  ON special_period_adjustment
  FOR EACH ROW EXECUTE FUNCTION special_period_at_most_one_per_day();

COMMENT ON FUNCTION special_period_at_most_one_per_day() IS
  'Makes spec §2.4''s «EXCLUDE guarantees at most one» true. The EXCLUDE on the table cannot: '
  'an all-patterns window and a per-pattern window over the same days have different '
  'exclusion keys and both are accepted. Raises `exclusion_violation`, so the API''s existing '
  '23P01 mapping answers 409 SpecialPeriodOverlap without a second branch.';

-- ------------------------ a yearly plan and its January slice are two rows
--
-- 0200's `roster_pattern_identity_live` is UNIQUE on
-- `(legal_entity_id, scope_site_id, COALESCE(scope_department_id,''), code, period_start)`.
-- Phosphate's A1 yearly plan starts on 2026-01-01 and its JANUARY SLICE starts on
-- 2026-01-01, so under that index they cannot both be called A1 in the same scope — and
-- spec §2.1 requires exactly that: «a yearly plan … monthly slices are cut from it; BOTH
-- ARE PATTERNS with BR-14 identity». `seed-phosphate-plan-matches-fixture.spec.ts`
-- reproduced the collision against the real schema (23505, detail `(…, A1, 2026-01-01)
-- already exists`) rather than assuming either way.
--
-- `period_kind` joins the key. BR-14 is untouched: two monthly slices of A1 for the same
-- month still collide, which is the identity the corpus is about — «A1 in July» and «A1 in
-- October» are different rows with different المطلوب. What the old index also forbade was
-- «A1 the year» beside «A1 the January of that year», which are not the same object at all:
-- one is 403 days and one is 31, and R-4 shows the first while R-7 computes from the second.

DROP INDEX roster_pattern_identity_live;

CREATE UNIQUE INDEX roster_pattern_identity_live ON roster_pattern
  (legal_entity_id, scope_site_id, COALESCE(scope_department_id, ''), code, period_kind, period_start)
  WHERE retired_at IS NULL;

-- ------------------------------------------- the Latin name every sibling has
--
-- `shift_type` and `cycle_definition` both carry `name_en`, `packages/contracts`'
-- `createPatternSchema` and `PatternRow` both declare it, and `roster_pattern` had no
-- column for it — so a create would have validated a field with nowhere to put it.

ALTER TABLE roster_pattern ADD COLUMN name_en TEXT;

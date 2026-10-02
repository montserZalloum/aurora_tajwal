-- PD-673 WS-B · punch_pair becomes the attendance SEGMENT (study §10, §15, §16, §18, §21 WS-B).
--
-- ADDITIVE, and additive is the whole point: §23.2 keeps every step of this workstream
-- reversible until the cut-over in WS-F, and the two enforcement items this file could
-- otherwise break on day one are held behind a gate that is NULL in this migration
-- (`attendance_segment_cutover.segments_required_from`, the appendix's «WS-B ordering
-- decision» point 1). Nothing that runs today reads differently after this file.
--
-- The overlap EXCLUSION constraint the study lists under WS-B is deliberately NOT here:
-- it makes a device import fail (23P01) on exactly the double-count case until WS-C's
-- held-or-effective decision exists in `upsertAttributedRecord`. It moves to WS-C's
-- migration, in the same commit as that decision. This file runs and REPORTS the
-- violation scan only — see the lane report (0 overlapping attributed, non-superseded
-- pairs in tajwal_dev, tajwal_fresh and the lane test DB).

-- ------------------------------------------------------------------ cut-over gate

-- The ONE row that turns R4's two triggers on. NULL today, and that is not «unset»:
-- NULL is the shipped state of the running product, whose hours-only writers (P1–P5 of
-- study §3) are removed in WS-F, not here. WS-F sets the date, and that UPDATE IS the
-- cut-over («pre-cut-over rows keep today's rule», R4/R10).
CREATE TABLE attendance_segment_cutover (
  id                      BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  segments_required_from  DATE
);

COMMENT ON TABLE attendance_segment_cutover IS
  'The WS-B cut-over gate (PD-673, study §11 R4/R10, appendix «WS-B ordering decision» 1). '
  'A SINGLETON: `id` is `true` and is the table''s whole primary key, so exactly one row can '
  'ever exist and `segments_required_from` has one unambiguous meaning. NULL means «today''s '
  'product, unchanged»: the two enforcement triggers below are then no-ops and every '
  'hours-only path keeps working until WS-F sets the date. The date is inclusive and applies '
  'ONLY to rows with entry_date >= it, which is what lets a period already open keep '
  'updating while the next period is already mandatory.';
COMMENT ON COLUMN attendance_segment_cutover.segments_required_from IS
  'The first attendance date expressed as segments. NULL = the gate is closed. WS-F sets it; '
  'nothing else writes it.';

INSERT INTO attendance_segment_cutover (id, segments_required_from) VALUES (true, NULL);

-- ------------------------------------------------------------------ punch_pair

-- R1's ORIGIN: «who vouches» — a machine, a supervisor''s repair, a supervisor''s
-- keyboard, or a suggestion a supervisor accepted. It sits BESIDE `pairing_method`
-- (PD-206), which answers the different question «which pairing rule produced this row» and
-- keeps all nine of its values, because the pairing engine and the cleaning rules must tell
-- a state-machine pairing from a FILO repair.
--
-- ADDED NULLABLE, BACKFILLED, THEN SET NOT NULL — in that order, in one transaction — so
-- the CHECK and the NOT NULL land on a table that already satisfies both. A NOT NULL column
-- added straight to a populated table without the backfill would either fail the migration
-- or need a DEFAULT that would then be the backfill, silently.
ALTER TABLE punch_pair ADD COLUMN origin TEXT;

-- THE BACKFILL IS `api/src/operations/attendance/segments/origin.ts`, EXECUTED IN SQL.
-- That file is the single mapping (it is what writers import and what the backfill had to
-- agree with), so the two are written side by side on purpose and must be changed together:
--
--   state_machine, roster_window, filo_row, filo_night_repair  -> device
--   manual_completion, manual_pair                             -> device_repaired
--   suggested                                                 -> roster_suggestion_accepted
--   manual, offline                                           -> the source_flag branch
--
-- The last line is the only one the method cannot answer alone, and it is not a
-- convenience: `manual` is PD-12''s from-to entry and `offline` is the same act captured on
-- a tablet, so both are «a supervisor typed two clocks» and nothing in `pairing_method`
-- distinguishes typing from ACCEPTING what the roster proposed. D2''s whole point is that
-- the two must never be conflated, and the answer lives on the record as «مقترح».
--
-- The record is found by `punch_pair_id` FIRST (a manual record sets it — PD-239 keeps
-- device records from doing so) and by the (person, contract, entry_date) KEY second, which
-- is how a device record''s pair is joined everywhere. The second lookup is what makes a
-- row with no link still get a real answer instead of a default.
UPDATE punch_pair p
   SET origin = CASE
     WHEN p.pairing_method IN ('manual', 'offline') AND COALESCE(
            (SELECT ar.source_flag FROM attendance_record ar WHERE ar.punch_pair_id = p.id LIMIT 1),
            (SELECT ar.source_flag
               FROM attendance_record ar
              WHERE ar.person_id = p.person_id
                AND ar.employment_contract_id IS NOT DISTINCT FROM p.employment_contract_id
                AND ar.entry_date = p.entry_date
              ORDER BY ar.id
              LIMIT 1)
          ) = 'مقترح'
       THEN 'roster_suggestion_accepted'
     WHEN p.pairing_method IN ('state_machine', 'roster_window', 'filo_row', 'filo_night_repair')
       THEN 'device'
     WHEN p.pairing_method IN ('manual_completion', 'manual_pair')
       THEN 'device_repaired'
     WHEN p.pairing_method = 'suggested'
       THEN 'roster_suggestion_accepted'
     ELSE 'supervisor_typed'
   END;

-- A row that survived the mapping with no origin would be a tenth `pairing_method` added
-- without a line in `origin.ts`, so it is raised rather than defaulted: the migration fails
-- loudly and the file that owns the mapping is the file a reader is sent to.
DO $$
DECLARE unlabelled INTEGER;
BEGIN
  SELECT count(*) INTO unlabelled FROM punch_pair WHERE origin IS NULL;
  IF unlabelled > 0 THEN
    RAISE EXCEPTION
      'punch_pair.origin: % row(s) received no origin; segments/origin.ts and this backfill disagree',
      unlabelled;
  END IF;
END $$;

ALTER TABLE punch_pair
  ALTER COLUMN origin SET NOT NULL,
  ADD CONSTRAINT punch_pair_origin_check CHECK (
    origin IN ('device', 'device_repaired', 'supervisor_typed', 'roster_suggestion_accepted'));

COMMENT ON COLUMN punch_pair.origin IS
  'PD-673 R1 — WHO VOUCHES for this interval, beside `pairing_method` (PD-206) which answers '
  'HOW it was paired. One of: device (a pairing rule produced it, no human act), '
  'device_repaired (real device evidence a human completed or re-paired — T-6), '
  'supervisor_typed (a supervisor typed the clocks), roster_suggestion_accepted (a supervisor '
  'accepted the roster''s proposal — D2, which is why a suggestion is never device evidence). '
  'It is the per-SEGMENT truth and is shown wherever a segment is shown; '
  '`attendance_record.source_flag` is the per-RECORD rollup of it (study §10). The single '
  'mapping is api/src/operations/attendance/segments/origin.ts, which the writers import and '
  'which this column''s backfill reproduces in SQL.';

-- D2''s acceptance audit. `accepted_by`/`accepted_at` answer «WHO pressed it and WHEN», and
-- `suggested_in_at`/`suggested_out_at` answer «WHAT the roster proposed» — the second pair
-- is what makes an EDIT of a suggestion visible rather than silent (R5: acceptance requires
-- the submitted segment to EQUAL the server''s fresh suggestion; any difference is '
-- 'supervisor_typed with a reason, and the difference is only readable from these two).
ALTER TABLE punch_pair
  ADD COLUMN accepted_by        TEXT REFERENCES user_account(id),
  ADD COLUMN accepted_at        TIMESTAMPTZ,
  ADD COLUMN suggested_in_at    TIMESTAMPTZ,
  ADD COLUMN suggested_out_at   TIMESTAMPTZ;

-- «NOT NULL when the origin is roster_suggestion_accepted or supervisor_typed» IS A
-- RULE ABOUT NEW ROWS, NOT ABOUT THE COLUMN, so it is a BEFORE INSERT trigger rather than
-- a CHECK. A CHECK would be evaluated on every UPDATE too, and would therefore reject the
-- backfill-era rows this migration exists to keep — and, once WS-G drops the legacy
-- branches, would start rewriting history instead of policing the present. It is DORMANT
-- while the cut-over date is NULL, exactly like the two triggers further down.
CREATE FUNCTION public.punch_pair_acceptance_is_recorded() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
  AS $$
DECLARE required_from DATE;
BEGIN
  SELECT segments_required_from INTO required_from FROM attendance_segment_cutover WHERE id;
  IF required_from IS NULL OR NEW.entry_date < required_from THEN
    RETURN NEW;
  END IF;
  IF NEW.origin IN ('roster_suggestion_accepted', 'supervisor_typed')
     AND (NEW.accepted_by IS NULL OR NEW.accepted_at IS NULL) THEN
    RAISE EXCEPTION
      'punch_pair %: origin % must record accepted_by and accepted_at',
      NEW.id, NEW.origin
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER punch_pair_acceptance_is_recorded
  BEFORE INSERT ON punch_pair
  FOR EACH ROW EXECUTE FUNCTION public.punch_pair_acceptance_is_recorded();

COMMENT ON COLUMN punch_pair.accepted_by IS
  'The supervisor who vouched for a supervisor_typed or roster_suggestion_accepted segment '
  '(D2). Mandatory for those two origins on rows on or after the cut-over date, enforced by '
  'punch_pair_acceptance_is_recorded rather than by a CHECK — a CHECK would also police the '
  'pre-cut-over rows the backfill above is required to keep. NULL for device and '
  'device_repaired: a machine does not have a supervisor behind it.';

-- §15 / L-1: a device segment that collides with an effective non-device segment is STORED
-- held — kept, never refused (evidence is never dropped), never counted, never summed —
-- and opens a critical `segment_conflict` item. `held_by_item_id` IS THAT MARKER, and it
-- is how a stored-but-inert segment stays in the table without being a segment.
--
-- HOW IT DIFFERS FROM `review_item_id` (0300:335), which is the reason both exist:
--   · `review_item_id` is a free-text/nullable column on the pair naming the queue item
--     that PRODUCED or TOUCHED it — a pairing still awaiting attribution review. It says
--     nothing about whether the row counts.
--   · `held_by_item_id` is a real foreign key to `review_queue_item(id)` and it says the
--     row is INERT: it is evidence, and it is excluded from every effective read by the
--     ONE predicate in `segments/effective-segments.ts`. Clearing it is what makes the
--     segment count again, so a resolution is one UPDATE with an audit event beside it.
-- A row may carry both: the item that raised the hold is the item that cleared it.
ALTER TABLE punch_pair
  ADD COLUMN held_by_item_id TEXT REFERENCES review_queue_item(id);

COMMENT ON COLUMN punch_pair.held_by_item_id IS
  'PD-673 §15 / R7 (L-1). NON-NULL means this row is HELD EVIDENCE, not attendance: it is '
  'kept forever (R2) and read by nothing that counts hours, because the ONE effective '
  'predicate (api/src/operations/attendance/segments/effective-segments.ts) carries '
  '`held_by_item_id IS NULL` beside its attributed and non-superseded clauses. It is how a '
  'late device punch collides with an approved segment without either being lost or being '
  'counted twice. DISTINCT FROM `review_item_id` (0300:335), which records which review item '
  'touched the pair and does not affect whether it counts: held_by_item_id is a foreign key '
  'and a counting switch, review_item_id is a provenance note. NULL for every effective '
  'segment.';

-- R1: «An attendance-based contract''s attended day is one or more complete segments
-- [in_at, out_at)». An IN with no OUT is EVIDENCE waiting for a supervisor — which is what
-- `unpaired_punch`/`orphan_out` are for (R6) and what `has_open_evidence` reports on a cell
-- — and it was never attendance, because a half interval cannot be summed into a day''s
-- hours without inventing the missing clock.
--
-- VERIFIED BEFORE THIS LINE, not assumed (the study required the count):
--   SELECT count(*) FROM punch_pair WHERE out_at IS NULL OR duration_seconds IS NULL;
--     tajwal_dev      -> 0   (6 046 pairs)
--     tajwal_fresh    -> 0   (694 pairs)
--     tajwal_test_io_wsb -> 0 (0 pairs — schema-only lane DB)
-- The SQL and the result are reproduced in the lane report, so the claim is checkable
-- against the shared databases rather than taken from a comment.
--
-- `punch_pair_duration_is_exact` (0300) already ties the two: it forces
-- `duration_seconds = EXTRACT(EPOCH FROM (out_at - in_at))` whenever the pair is closed, and
-- leaves both NULL together otherwise, so making one NOT NULL cannot desynchronise them.
-- `punch_pair_order` (`out_at > in_at`) and the exact-duration CHECK both become
-- unconditional, which is the D7 24 h allowance being already storable: a 24 h shift is
-- `out_at = in_at + 24 h` in INSTANTS, never equal clocks, so nothing here refuses it.
ALTER TABLE punch_pair
  ALTER COLUMN out_at SET NOT NULL,
  ALTER COLUMN duration_seconds SET NOT NULL;

-- §15: the unique index gains `superseded_by_pair_id IS NULL`, so editing only the OUT of a
-- typed segment after a correction has superseded the earlier one stops raising 23505.
-- Without the extra clause the index keeps treating a superseded row as a claim on
-- (person, entry_date, in_at) forever, and the very edit the supersede link exists to
-- permit is the one edit the database refuses.
DROP INDEX punch_pair_one_manual_per_person_start;
CREATE UNIQUE INDEX punch_pair_one_manual_per_person_start
  ON punch_pair (person_id, entry_date, in_at)
  WHERE in_event_id IS NULL AND person_id IS NOT NULL AND superseded_by_pair_id IS NULL;

-- R1''s shift-grouping rule amends BR-5''s «date of the first entry punch» for every
-- segment after the first, which is the comment this column carries. Re-COMMENTED, never
-- edited in place: 0300 is an applied migration file.
COMMENT ON COLUMN punch_pair.entry_date IS
  'PD-673 R1 / study §16 — the SHIFT-GROUPING rule, which amends BR-5''s «the date of the '
  'first entry punch» for every segment after the first (a split shift''s segments share one '
  'day, where each punch''s own date would have produced two records). A segment belongs to '
  'roster day D when its IN falls inside D''s shift window extended by '
  'grace_policy.shift_grouping_tolerance; otherwise, when the IN lies within '
  'grace_policy.split_break_max of the PREVIOUS segment''s OUT, it belongs to that segment''s '
  'day; otherwise it is the Amman date of its own IN. Today''s writers compute this per '
  'punch (the state machine, T-6 punches.service.ts:495-497); the rule becomes ONE function '
  'shared by pairing, T-6 and manual capture in WS-C, and this comment is where its answer '
  'is recorded. Asia/Amman, not the session''s TimeZone (CONVENTIONS §3) — `timestamptz::date` '
  'would answer about the wrong midnight for every evening shift.';

-- ------------------------------------------------- attendance_record: the shell flag

-- R10''s exception to R1''s «an attended day is one or more complete segments». A
-- PD-619 re-attribution keeps a record row at zero when its LAST pair moves to another
-- contract (`record-upsert.ts:137-152`): the person worked, the hours are on the other
-- contract''s record, and this one is a shell. It is not a zero-hour attendance record and
-- must never be counted as one — the flag is what lets the ≥1-segment trigger below
-- recognise it instead of either refusing the re-attribution or, worse, accepting a record
-- that will never have a segment.
--
-- DEFAULT false, and only the shell path sets it: this is the ONLY write-path change in
-- WS-B.
ALTER TABLE attendance_record
  ADD COLUMN voided_by_reattribution BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN attendance_record.voided_by_reattribution IS
  'PD-673 R10. TRUE marks a PD-619 RE-ATTRIBUTION SHELL: the record was left at zero because '
  'its last segment moved to another employment contract, so it is not a zero-hour attendance '
  'record and never counts as attendance, presence or an SS day. It is the single exception '
  'to the ≥1-effective-segment rule (attendance_record_has_effective_segment), and it is set '
  'in exactly one place — the re-attribution UPDATE in '
  'api/src/operations/attendance/records/record-upsert.ts. Default false everywhere else, so '
  'no existing writer had to change.';

-- --------------------------------------------- the two enforcement triggers (R4, D5)

-- R4: «`times_unknown` is never set true by any product path after cut-over: a BEFORE
-- INSERT/UPDATE trigger refuses `true` on insert and any false → true transition».
--
-- NOT `NOT VALID` and NOT A CHECK: a CHECK on `NOT times_unknown` would refuse the seven
-- legacy rows that are already true, and the study rejected that reading outright [R] — the
-- rows are history, they stay readable (day-sum fallback, «بلا أوقات», the legacy T-9
-- print) until WS-G, and they keep updating freely (payable recompute, device upsert,
-- department move). What must stop is the TRANSITION, which is why the trigger compares
-- OLD on UPDATE and says nothing on UPDATE otherwise.
--
-- DORMANT while the cut-over date is NULL, which is what keeps WS-B additive: today's five
-- hours-only producers (study §3 P1–P5) keep writing the flag, and they are removed in
-- WS-F, not here.
CREATE FUNCTION public.attendance_record_refuses_times_unknown() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
  AS $$
DECLARE required_from DATE;
BEGIN
  -- The ONE test-only escape (study §19): the legacy unit witness builds a pre-cut-over
  -- row inside its own transaction and needs a door the running product has no key for. A
  -- custom GUC rather than a role or a session flag, because `set_config(…, false)` is
  -- transaction-local and cannot leak past a commit into production.
  IF current_setting('tajwal.allow_legacy_times_unknown', true) = 'on' THEN
    RETURN NEW;
  END IF;
  SELECT segments_required_from INTO required_from FROM attendance_segment_cutover WHERE id;
  IF required_from IS NULL OR NEW.entry_date < required_from THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.times_unknown THEN
    RAISE EXCEPTION
      'attendance_record %: times_unknown cannot be set on insert (PD-673 R4) — attendance times come from segments',
      NEW.id
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.times_unknown AND NOT OLD.times_unknown THEN
    RAISE EXCEPTION
      'attendance_record %: times_unknown cannot become true (PD-673 R4) — attendance times come from segments',
      NEW.id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER attendance_record_refuses_times_unknown
  BEFORE INSERT OR UPDATE ON attendance_record
  FOR EACH ROW EXECUTE FUNCTION public.attendance_record_refuses_times_unknown();

-- D1/D5: an attendance-based contract''s attended day is one or more COMPLETE segments, and
-- no record exists to express a day STATE (absent, leave, rest, exempt). So a post-cut-over
-- record with no effective segment is refused — EXCEPT a PD-619 re-attribution shell.
--
-- DEFERRED, not immediate, and the reason is physical: the from-to correction inserts the
-- replacement pair and only then points the old ones at it
-- (offline-capture.ts:629-658), and the pairing path creates the pair before the record
-- exists. An immediate check would refuse a transaction that is momentarily, and correctly,
-- mid-way. `INITIALLY DEFERRED` puts the question at COMMIT, where the answer is real, and
-- matches the study''s own §15 constraint that the held-or-effective decision is taken under
-- a per-person lock before the constraint is reached.
--
-- «EFFECTIVE» IS THE ONE PREDICATE, in the same three clauses as
-- `segments/effective-segments.ts`: attributed to THIS record''s contract, not superseded,
-- not held, and complete.
CREATE FUNCTION public.attendance_record_has_effective_segment() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
  AS $$
DECLARE required_from DATE;
        segments INTEGER;
BEGIN
  SELECT segments_required_from INTO required_from FROM attendance_segment_cutover WHERE id;
  IF required_from IS NULL OR NEW.entry_date < required_from THEN
    RETURN NULL;
  END IF;
  IF NEW.voided_by_reattribution THEN
    RETURN NULL;
  END IF;
  SELECT count(*) INTO segments
    FROM punch_pair p
   WHERE p.employment_contract_id = NEW.employment_contract_id
     AND p.entry_date = NEW.entry_date
     AND p.superseded_by_pair_id IS NULL
     AND p.held_by_item_id IS NULL
     AND p.out_at IS NOT NULL;
  IF segments < 1 THEN
    RAISE EXCEPTION
      'attendance_record %: an attended day needs at least one effective segment (PD-673 R1)',
      NEW.id
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER attendance_record_has_effective_segment
  AFTER INSERT OR UPDATE ON attendance_record
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.attendance_record_has_effective_segment();

-- ------------------------------------------------- the enum widenings (R7, R8, §15.4)

-- §11 R8: an APPROVED REDUCTION is an adjustment like a discretion, not a correction of
-- what happened. `correction` is retired for NEW rows in WS-C; the value stays readable for
-- legacy rows, exactly as `times_unknown` does.
ALTER TABLE attendance_adjustment DROP CONSTRAINT attendance_adjustment_kind_check;
ALTER TABLE attendance_adjustment ADD CONSTRAINT attendance_adjustment_kind_check
  CHECK (kind IN ('grace', 'discretion', 'correction', 'repair', 'approved_reduction'));

-- §15 / L-1: the late-device-punch conflict, which is CRITICAL and deliberately NOT
-- presence-holding — the day stays `present` on its approved segments and pay does not move
-- from the item alone. That is why this is a kind and not a PRESENCE_HOLDING_KINDS entry.
ALTER TABLE review_queue_item DROP CONSTRAINT review_queue_item_kind_check;
ALTER TABLE review_queue_item ADD CONSTRAINT review_queue_item_kind_check
  CHECK (kind IN (
    'unpaired_punch', 'orphan_out', 'over_20h_span',
    'over_16h_person_day', 'over_24h_person_day',
    'attribution_ambiguous', 'unknown_badge', 'ambiguous_badge',
    'foreign_candidate', 'department_string_mismatch',
    'roster_mismatch', 'punch_state_breach',
    'geographic_implausibility',
    'sync_conflict', 'stale_reference_disagreement',
    'midnight_ph_choice', 'unauthorised_overtime',
    'cross_statement_duplicate',
    'negative_rest_gap', 'advance_recovery',
    'negative_net', 'tax_brackets_missing', 'roster_exceeds_nominal',
    'cycle_window_breach', 'ss_pot_divergence', 'advance_reconciliation_gap',
    'billing_no_rate', 'billing_correction_choice',
    'classification_missing', 'cross_contract_overlap',
    'segment_conflict'
  ));

COMMENT ON CONSTRAINT review_queue_item_kind_check ON review_queue_item IS
  'PD-673 adds segment_conflict (R7, L-1): a real device segment arrived after a supervisor '
  'approved one and overlaps it. The device segment is STORED held, never refused and never '
  'silently replacing the approved one. It is NOT presence-holding (PD-545 amended): the day '
  'stays present on its approved segments, so the item alone moves no pay — the money effect '
  'is person-scoped and lands in WS-C (that person''s slip halted, the record''s billing lines '
  'held, the department-month close blocked).';

-- §15.4: the same person-scoped halt, as a reason. The slip keeps its rate and its money
-- and pays 0 in that run; the reason names the open conflict.
ALTER TABLE payslip DROP CONSTRAINT payslip_halt_reason_check;
ALTER TABLE payslip ADD CONSTRAINT payslip_halt_reason_check CHECK (halt_reason IN (
  'negative_net', 'continuity', 'no_rule', 'ambiguous_rule',
  'tax_brackets_empty', 'roster_exceeds_nominal', 'ss_reservation_pending',
  'denominator_inversion', 'ss_pot_missing', 'override_unmatched', 'negative_net_suspended',
  'segment_conflict'));

-- §15.4: the same conflict as a billing hold. `billing_line_no_rate_has_no_money` (0703) ties
-- a null rate/amount to `no_rate` ALONE, so a segment_conflict hold keeps its rate and its
-- amount while `billable = false` — visible money that is not moving, which is what §15.4
-- asks for.
ALTER TABLE billing_line DROP CONSTRAINT billing_line_hold_reason_check;
ALTER TABLE billing_line ADD CONSTRAINT billing_line_hold_reason_check
  CHECK (hold_reason IS NULL OR hold_reason IN (
    'unauthorised_overtime', 'no_rate', 'midnight_choice_pending', 'no_punch_times',
    'roster_unassigned', 'segment_conflict'));

-- ------------------------------------------------------------------ re-comments

-- R9 supersedes «Attendance is still captured for these people». The study calls this one
-- out by file and line, and 0103 is an applied migration: re-COMMENTED, never edited.
COMMENT ON COLUMN person.fingerprint_exempt IS
  'FR-EMP-11, as amended by PD-673 R9. A TARGETING ATTRIBUTE only, and — per the previous '
  'comment on this column — attendance is NO LONGER captured for these people by default. '
  'Exempt means pay that does not depend on time attendance, tested per CONTRACT and per DATE '
  'by isFixedPayExempt(contract, date): this flag AND employment_contract.pay_rate_kind = '
  'monthly AND the resolved fingerprint_exempt_policy on that date = '
  'fixed_salary_no_premiums. A contract that passes needs no segments: nothing is created '
  'to compensate for a missing punch, and missing punches raise no incomplete exception. '
  'Punches the person does make are kept and shown as evidence and are never priced. A flag '
  'set on a daily/hourly (or non-fixed-policy) contract is a CONFIGURATION CONFLICT, not a '
  'business case: that contract is attendance-based until it is corrected.';

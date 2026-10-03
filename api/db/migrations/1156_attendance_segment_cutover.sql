-- PD-673 WS-F · THE CUT-OVER (study §11 R4/R10, appendix «WS-F owner rulings» 1).
--
-- WS-B's `attendance_segment_cutover` singleton is what every enforcement decision in this
-- model hangs off, and it has been NULL since 1150 — deliberately, because the hours-only
-- writers it would have refused (P1–P5 of study §3) only disappear in WS-F. Those arms are
-- gone. This file is the switch, and it is deliberately the smallest migration in the
-- workstream: it writes one date and takes one privilege away. Everything else in WS-F is
-- the code and the fixtures that had to already be true for this line to be legal.
--
-- ── WHY '2000-01-01' AND NOT A GO-LIVE DATE ────────────────────────────────────────────
--
-- The owner ruled an IMMEDIATE cut-over (WS-F owner rulings, 3 Oct 2026): `2000-01-01` is
-- earlier than every attendance row any environment holds, so there is no grandfathered
-- hours-only model anywhere — not for open periods, not for last quarter, not for a row
-- that predates the company's first device. That is a different product from «WS-F sets the
-- date at go-live», and the difference is what makes the rest of the rules bite:
--
--   · R4's `times_unknown` refusal covers every row, so no product path can write the flag
--     and no legacy row can be re-flipped into it.
--   · R1's «an attended day is one or more complete segments» covers every row, so an
--     hours-only record is not merely discouraged — it is refused at COMMIT.
--   · R10's day-states-not-zero-records holds for history, not only for the future: a typed
--     zero is no longer a row that can be created, anywhere, ever again.
--
-- `2000-01-01` is therefore a DATE OF INTENT, not a data range. It says «the segment model
-- has no first day» — which is the sentence the whole of PD-673 is, restated in the one
-- place a database can enforce it. A later `UPDATE` that moved this date forward would
-- re-open the hours-only model for everything before it, and the app role must not be able
-- to do that by accident; that is the second half of this file.
--
-- ── THE REVOKE, AND WHY IT IS THE OTHER HALF ───────────────────────────────────────────
--
-- `0002` grants the app role `SELECT, INSERT, UPDATE, REFERENCES` on every table, and 0002's
-- own default privileges do the same for every table a later phase creates — so the role
-- inherited UPDATE on this singleton the moment 1150 created it, and could have closed the
-- gate (or moved it to a date that re-grants the hours-only model) with a single UPDATE
-- from any code path that got a `Queryable`. The gate is a PRODUCT DECISION (this file),
-- not a runtime setting. 0002's header says it plainly: «a forgotten GRANT is a bug you
-- notice, a forgotten REVOKE is a bug you do not», and this is the one row where the
-- default privilege is the bug.
--
-- Only UPDATE goes. SELECT stays, because a reader must still be able to ask «is this day
-- segment-backed?» — `segment-arrival.ts` and `assessment.service.ts` both do exactly that,
-- and their whole post-cut-over branch hangs off the answer. DELETE and TRUNCATE were never
-- granted to the app (0002), and INSERT is revoked too: the singleton row is created by
-- 1150 and its value is set by this file. A product path that needs to move the date is not
-- a product path, it is a migration.

DO $$
DECLARE
  app text := current_setting('tajwal.app_role');
  current_value DATE;
BEGIN
  SELECT segments_required_from INTO current_value FROM attendance_segment_cutover WHERE id;
  IF current_value IS NOT NULL THEN
    -- Idempotent on a re-run, and LOUD on a changed value. A migration file that silently
    -- overwrote a date somebody moved by hand would hide exactly the accident the REVOKE
    -- below exists to prevent.
    IF current_value <> DATE '2000-01-01' THEN
      RAISE EXCEPTION
        'attendance_segment_cutover.segments_required_from is % — WS-F ruling 1 sets it to 2000-01-01; '
        'moving it back re-opens the hours-only model', current_value;
    END IF;
    RETURN;
  END IF;

  UPDATE attendance_segment_cutover
     SET segments_required_from = DATE '2000-01-01'
   WHERE id
     AND segments_required_from IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'attendance_segment_cutover holds no singleton row (id = true); 1150 creates it and it is never re-created';
  END IF;
END
$$;

DO $$
DECLARE
  app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format(
    'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON attendance_segment_cutover FROM %I', app);
  -- SELECT is deliberately NOT revoked: `segments/segment-arrival.ts:246` and
  -- `payroll/ss/assessment.service.ts:256` read the date to know whether a day is
  -- segment-backed, and both are post-cut-over readers. Reading the gate is normal;
  -- moving it is not.
END
$$;

COMMENT ON TABLE attendance_segment_cutover IS
  'PD-673 WS-F cut-over gate (study §11 R4/R10, WS-F owner ruling 1), SET. '
  '`segments_required_from = 2000-01-01` means there is no grandfathered hours-only model: '
  'every attendance row in every environment, past or future, is segment-backed. The date is '
  'inclusive and applies to rows with `entry_date >=` it, so with this value in force that '
  'is every row. The three enforcement triggers of 1150 — `times_unknown` may not be set '
  'and may not become true, a `supervisor_typed`/`roster_suggestion_accepted` segment must '
  'record its acceptance, and an attendance record needs at least one effective segment — '
  'are live for all writes from this migration onward. The app role has SELECT and no '
  'write privilege on this table: the cut-over date is a product decision taken in a '
  'migration, never a runtime setting, and a bug that could close the gate with one UPDATE '
  'would be invisible until the hours-only model had quietly come back.';

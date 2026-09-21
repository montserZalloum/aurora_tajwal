-- 0610 · holiday confirmation is PER BLOCK, by explicit act (PD-482)
--
-- A-8's redesign (21 Sep 2026). Two things were true of the shipped schema and neither is
-- the model anybody wants:
--
--   · `holiday_calendar.unconfirmed` is a CALENDAR-level flag and `holiday.unconfirmed` a
--     per-ROW one, seeded TRUE for the whole 2026 calendar and read by nothing downstream.
--   · Confirmation is a GOVERNANCE fact — «the customer has delivered this calendar» — and
--     it belongs to the unit a person actually confirms: a holiday BLOCK (the rows sharing
--     a `block_id`, or the single row whose `block_id` IS NULL), never a whole year and
--     never one day of a multi-day Eid run.
--
-- So confirmation moves to the block, stored per row but ALWAYS written for every member
-- in one transaction: `confirmed_at`/`confirmed_by`, with `confirmed_by` a real
-- `user_account.id`. `HolidayCalendarRow.confirmation_status` is DERIVED on read from the
-- calendar's ACTIVE blocks and stored nowhere — a stored status is a second truth that
-- drifts the moment a block is archived or a new one arrives.
--
-- CONFIRMATION IS A GOVERNANCE FACT, NOT A PAYROLL SWITCH. The payroll effect
-- (`pattern_day.day_kind`) is bound on create and reverted on archive whatever the
-- confirmation state; confirming never locks a holiday. Only PAID PAYROLL does
-- (`payslip.status = 'settled'`, PD-374's single writer) and then the path is فروقات /
-- a reopen, never a rewrite of the calendar the money was computed from.
--
-- BACKFILL, preserving today's effective meaning: a row was confirmed only when BOTH
-- flags were false. `created_by` is the only actor the old schema kept, so it becomes the
-- confirming account — BUT ONLY when it names a real `user_account` row. The seed's
-- `SEED_ACTOR` ('seed') and every fixture's 'fixture' are not accounts, and inventing an
-- account for them would make an unattributed write look as if a person had confirmed it;
-- those rows stay UNCONFIRMED. The seeded 2026 calendar is `unconfirmed = true` on the
-- calendar AND on every day (`api/db/seed/p2/calendar.ts`), so this backfill confirms
-- nothing there, which is the honest reading of «أنا ما حدّدت العطل بالسنة» (third
-- meeting §9).

-- ---------------------------------------------------- the confirmation, per row

ALTER TABLE holiday
  ADD COLUMN confirmed_at TIMESTAMPTZ,
  ADD COLUMN confirmed_by TEXT REFERENCES user_account(id);

-- The pair is one fact: a confirmation has both a moment and an author, or neither.
ALTER TABLE holiday
  ADD CONSTRAINT holiday_confirmation_pair
  CHECK ((confirmed_at IS NULL) = (confirmed_by IS NULL));

UPDATE holiday h
   SET confirmed_at = h.created_at, confirmed_by = h.created_by
  FROM holiday_calendar hc
 WHERE hc.id = h.calendar_id
   AND NOT h.unconfirmed
   AND NOT hc.unconfirmed
   AND h.created_by IN (SELECT id FROM user_account);

-- Both old flags go. A column nothing reads is a column somebody will read next year and
-- believe; the derived status is `holiday_calendar.confirmation_status` on the wire.
ALTER TABLE holiday DROP COLUMN unconfirmed;
ALTER TABLE holiday_calendar DROP COLUMN unconfirmed;

-- The derived-status query groups a calendar's active rows by
-- `COALESCE(block_id, id)`; this index is the one that walk wants.
CREATE INDEX holiday_calendar_block
  ON holiday (calendar_id, COALESCE(block_id, id))
  WHERE archived_at IS NULL;

-- ------------------------------------------------------------- the audit verbs
--
-- 0202's list, plus `confirm`/`unconfirm`. The vocabulary is a closed CHECK on purpose
-- (0107's argument) and a governance act that is not a create/update/archive needs its own
-- word: recording «the customer delivered the Eid block» as an `update` would leave the
-- fact indistinguishable from a corrected spelling.

ALTER TABLE audit_event DROP CONSTRAINT audit_event_action_check;

ALTER TABLE audit_event ADD CONSTRAINT audit_event_action_check
  CHECK (action IN (
    'create', 'update', 'archive', 'read', 'login', 'logout', 'login_failed',
    'activate', 'fork', 'approve', 'reject', 'apply', 'void', 'export', 'import',
    'merge', 'suspend', 'deactivate', 'flip', 'confirm', 'unconfirm'));

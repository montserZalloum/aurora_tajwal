-- 1155_billing_line_roster_required.sql
--
-- PD-673 R13 (study §12.4 item 3, OD-7): a fixed-pay exempt contract is billed from the
-- COMMERCIAL contract, never from attendance. Where the price is hourly, the charge is the
-- roster's «المطلوب» — not a device total — and that line has to be able to say so on its
-- own row, in the database, so a reader of an invoice can never mistake it for attendance.
--
-- This migration is ADDITIVE and reserves the vocabulary. It writes no line: the
-- `roster_required` source in `billing/run/service.ts` is the writer, and it ships with this
-- vocabulary already in place rather than widening a live CHECK under a running run.
--
-- WHAT IS ADDED
--   1. `source_kind = 'roster_required'` — a new line kind beside `rest_pay` /
--      `holiday_unworked`, because this line is NEITHER: it is not a rest entitlement and
--      not a holiday allowance, it is the period's rostered hours. It fits the same subject
--      shape as those two (a contract, a person, a title, `uom = 'hour'`), and it must NOT
--      fit `attendance`'s, which would require an `attendance_record_id` and a
--      `billing_classification_id` — precisely the two things a `roster_required` line does
--      not have, and whose absence is the whole point of the rule.
--   2. `classification_source = 'roster_required'` — the same fact on the column that
--      already answers «which source produced this line's hours». `none` was the only
--      honest value before, meaning «these hours did not come from a classification».
--   3. `quantity_basis` — NEW, `NOT NULL DEFAULT 'actual_attendance'`, so every existing row
--      keeps the meaning it always had without a backfill that could get it wrong. R13
--      forbids `actual_attendance` for a `roster_required` line and the shape CHECK below
--      enforces it, so the two can never be confused. An existing hourly line's basis is
--      `actual_attendance` by definition; a `lump_sum` carries a `quantity`, not seconds, so
--      its basis stays `actual_attendance` too and means «not derived from a roster».
--
-- THE IDEMPOTENCY INDEX. `billing_line_one_rest_or_holiday` is what stops a re-run writing
-- a second rest or holiday line for the same contract and period. A `roster_required` line
-- needs the same guarantee or a re-run would double the client's hours, so it joins that
-- index rather than getting a near-identical sibling that the two kinds would then have to
-- agree about.
--
-- §12.4's rollout rule is unchanged by this: the `roster_required` source and the
-- exclusion it belongs with land together, never the exclusion alone.

-- ── 1. The new line kind ────────────────────────────────────────────────────────────────
ALTER TABLE billing_line DROP CONSTRAINT billing_line_source_kind_check;
ALTER TABLE billing_line
  ADD CONSTRAINT billing_line_source_kind_check CHECK (source_kind IN
    ('attendance', 'rest_pay', 'holiday_unworked', 'lump_sum', 'non_labor', 'adjustment',
     'roster_required'));

COMMENT ON COLUMN billing_line.source_kind IS
  'PD-673 R13: `roster_required` is the exempt contract''s period charge at the roster''s '
  '«المطلوب» (face = ''billing''), never an attendance quantity. It is distinct from '
  '`rest_pay` and `holiday_unworked` because those are day entitlements and this is the '
  'period''s rostered hours; it shares their subject shape and deliberately NOT '
  '`attendance''s, which would demand the record and classification a rostered charge does '
  'not have.';

-- ── 2. The source that produced the hours ────────────────────────────────────────────────
ALTER TABLE billing_line DROP CONSTRAINT billing_line_classification_source_check;
ALTER TABLE billing_line
  ADD CONSTRAINT billing_line_classification_source_check CHECK (classification_source IN
    ('roster_comparison', 'checkout_threshold', 'calendar', 'none', 'roster_required'));

COMMENT ON COLUMN billing_line.classification_source IS
  'PD-673 R13 adds `roster_required`: the quantity came from the rostering projection at '
  'face = ''billing'', not from a classification of attendance. `none` remains the value for '
  'a line whose hours came from neither (rest_pay, lump_sum, non_labor, adjustment).';

-- ── 3. The basis of the quantity ─────────────────────────────────────────────────────────
ALTER TABLE billing_line
  ADD COLUMN quantity_basis TEXT NOT NULL DEFAULT 'actual_attendance';

ALTER TABLE billing_line
  ADD CONSTRAINT billing_line_quantity_basis_check CHECK (quantity_basis IN
    ('actual_attendance', 'roster_required_hours'));

COMMENT ON COLUMN billing_line.quantity_basis IS
  'PD-673 R13 «Line provenance»: what the quantity on this line is a measurement OF. '
  '`actual_attendance` is the default and the meaning of every line that existed before this '
  'migration, so no backfill can be wrong. `roster_required_hours` is «المطلوب» from the '
  'rostering projection — NOT a device total and not actual attendance, which is exactly what '
  'the invoice label «حسب الساعات المطلوبة في الروستر — ليست حضورًا فعليًا» says. The two are '
  'mutually exclusive per line, and the shape CHECK below enforces it.';

-- ── 4. The subject rule for the new kind ─────────────────────────────────────────────────
-- Mirrors the `rest_pay`/`holiday_unworked` branch deliberately: a contract, a person, a
-- billing title, an hourly unit, and never a non-labor hour class. It does NOT require
-- `attendance_record_id` or `billing_classification_id` — there is no record, and a
-- constraint that asked for one would be asking a rostered charge to invent attendance.
ALTER TABLE billing_line DROP CONSTRAINT billing_line_subject_by_kind;
ALTER TABLE billing_line
  ADD CONSTRAINT billing_line_subject_by_kind CHECK (
    (source_kind = 'attendance'
       AND attendance_record_id IS NOT NULL
       AND billing_classification_id IS NOT NULL
       AND employment_contract_id IS NOT NULL
       AND person_id IS NOT NULL
       AND entry_date IS NOT NULL
       AND billing_title_id IS NOT NULL
       AND uom = 'hour'
       AND hour_class <> 'non_labor')
    OR (source_kind IN ('rest_pay', 'holiday_unworked', 'roster_required')
       AND employment_contract_id IS NOT NULL
       AND person_id IS NOT NULL
       AND billing_title_id IS NOT NULL
       AND uom = 'hour'
       AND hour_class <> 'non_labor')
    OR (source_kind = 'lump_sum'
       AND price_list_item_id IS NOT NULL
       AND billing_title_id IS NOT NULL
       AND uom = 'month'
       AND hour_class <> 'non_labor')
    OR (source_kind = 'non_labor'
       AND non_labor_usage_id IS NOT NULL
       AND billing_title_id IS NULL
       AND hour_class = 'non_labor')
    OR (source_kind = 'adjustment'
       AND adjusts_billing_line_id IS NOT NULL)),
  ADD CONSTRAINT billing_line_roster_required_basis CHECK (
    source_kind <> 'roster_required'
      OR (classification_source = 'roster_required' AND quantity_basis = 'roster_required_hours'));

-- ── 5. One rostered charge per contract and period ───────────────────────────────────────
-- Same partial index as rest/holiday, for the same reason: a re-run must be idempotent or
-- the client is invoiced the same rostered hours twice.
DROP INDEX IF EXISTS billing_line_one_rest_or_holiday;
CREATE UNIQUE INDEX billing_line_one_rest_or_holiday
  ON billing_line (employment_contract_id, source_kind, period_of_work)
  WHERE source_kind IN ('rest_pay', 'holiday_unworked', 'roster_required')
    AND adjusts_billing_line_id IS NULL AND status <> 'void';

-- `billing_line_one_price` is scoped by `attendance_record_id IS NOT NULL`, so a
-- `roster_required` line (which has none) is already outside it — no change needed there,
-- and the name is left alone because renaming it would churn the migrations that reference it.

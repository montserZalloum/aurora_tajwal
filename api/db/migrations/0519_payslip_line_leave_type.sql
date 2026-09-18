-- 0519 · payslip_line.leave_type_id
--
-- PD-433 (DECISIONS.md, the LAST table) / PD-412's owed schema change. A `leave_pay`
-- line names the request's leave type; every OTHER line names none — the CHECK is the
-- relationship, not a nullable convenience column. Every file splits sick (BF/BG, or
-- BE/BF at golden/phosphate/tadamon) from annual (BH/BI, or BG/BH) — the engine wrote
-- ONE typeless `leave_pay` line per request, so a person with BOTH types in one month
-- read the Σ of both lines on BOTH column pairs (golden يوسف زعل حسين أبو نوير's last
-- four (d) cells) and a sick-tier mispricing could hide behind an annual line.
-- `leave_request.leave_type_id` (0506) already names the type; this column carries it
-- onto the priced line so a reader — the corpus harness, P-4 — never has to guess which
-- request a line came from.
--
-- BACKFILL. `payslip_line` carries no `leave_request_id` (PD-412's other half, not
-- reopened here), so an existing `leave_pay` row cannot be backfilled from SQL alone —
-- there is no join back to the request that priced it. The CHECK is therefore added
-- NOT VALID and validated in this SAME migration ONLY IF no untyped `leave_pay` row
-- exists: a fresh test/dev database, where `payslip_line` is empty at migration time,
-- validates immediately; a database that already carries pre-0519 `leave_pay` rows
-- keeps the constraint NOT VALID (enforced on every new write, unchecked against
-- history) until an operator re-runs or re-prices the periods that hold them.

ALTER TABLE payslip_line ADD COLUMN IF NOT EXISTS leave_type_id TEXT REFERENCES leave_type(id);

DO $$
DECLARE
  untyped_count INTEGER;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'payslip_line_leave_pay_has_type'
  ) THEN
    ALTER TABLE payslip_line ADD CONSTRAINT payslip_line_leave_pay_has_type
      CHECK ((line_type = 'leave_pay') = (leave_type_id IS NOT NULL)) NOT VALID;
  END IF;

  SELECT COUNT(*) INTO untyped_count
    FROM payslip_line WHERE line_type = 'leave_pay' AND leave_type_id IS NULL;

  IF untyped_count = 0 THEN
    ALTER TABLE payslip_line VALIDATE CONSTRAINT payslip_line_leave_pay_has_type;
    RAISE NOTICE 'payslip_line_leave_pay_has_type: validated (no untyped leave_pay rows)';
  ELSE
    RAISE NOTICE 'payslip_line_leave_pay_has_type: left NOT VALID (% untyped leave_pay row(s))', untyped_count;
  END IF;
END
$$;

COMMENT ON COLUMN payslip_line.leave_type_id IS
  'PD-433: the leave_pay line''s leave type (FK to leave_type, 0506), set from the '
  'leave_request it prices. NULL for every other line_type — the CHECK '
  'payslip_line_leave_pay_has_type is the relationship, both directions.';
COMMENT ON CONSTRAINT payslip_line_leave_pay_has_type ON payslip_line IS
  'PD-433 / PD-412. A leave_pay line ALWAYS names its type and no other line ever does: '
  '(line_type = ''leave_pay'') = (leave_type_id IS NOT NULL). Added NOT VALID because '
  'payslip_line carries no leave_request_id to backfill existing rows from (PD-412); '
  'validated in the same transaction only when no untyped leave_pay row exists.';

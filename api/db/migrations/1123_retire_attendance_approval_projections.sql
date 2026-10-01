-- 1123 · remove the payroll eligibility projection (PD-656 / PD-660)
--
-- The phase-4 attendance editor still reads the legacy station projection. Keep those
-- columns, their CHECK/FK/index, and the engine's projection writes until that lane moves
-- the editor to the workflow predicate. Payroll eligibility no longer reads this generated
-- column: its one definition is attendance_day_approval plus the canonical TS fingerprint.

ALTER TABLE attendance_record
  DROP COLUMN IF EXISTS payroll_eligible;

COMMENT ON COLUMN attendance_record.status IS
  'Display projection only (PD-656): approval eligibility is determined by attendance_day_approval plus the canonical TypeScript fingerprint check. current_station_id remains a legacy editor projection until phase 4 migrates its reader.';

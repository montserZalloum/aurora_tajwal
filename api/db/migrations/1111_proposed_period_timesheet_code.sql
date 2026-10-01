-- 1111 · Classification freshness (30 Sep 2026) — persist the distinct refusal on each
-- manual timesheet row when its attendance write lands in a close-proposed month.

ALTER TABLE public.timesheet_import_row
  DROP CONSTRAINT timesheet_import_row_error_codes,
  DROP CONSTRAINT timesheet_import_row_result_code;

ALTER TABLE public.timesheet_import_row
  ADD CONSTRAINT timesheet_import_row_error_codes CHECK (
    error_codes <@ ARRAY[
      'unknown_employee', 'ambiguous_employee', 'no_effective_contract', 'multiple_contracts',
      'out_of_scope', 'period_closed', 'period_proposed', 'invalid_date', 'invalid_time',
      'invalid_hours', 'overlap', 'person_day_over_24h', 'duplicate_row', 'reason_invalid',
      'device_attendance_exists', 'adjust_permission'
    ]::TEXT[]
  ),
  ADD CONSTRAINT timesheet_import_row_result_code CHECK (
    result_code IS NULL OR result_code IN (
      'unknown_employee', 'ambiguous_employee', 'no_effective_contract', 'multiple_contracts',
      'out_of_scope', 'period_closed', 'period_proposed', 'invalid_date', 'invalid_time',
      'invalid_hours', 'overlap', 'person_day_over_24h', 'duplicate_row', 'reason_invalid',
      'device_attendance_exists', 'adjust_permission'
    )
  );

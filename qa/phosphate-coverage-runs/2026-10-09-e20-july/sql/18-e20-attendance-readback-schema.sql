-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only schema inventory for the final E20 attendance readback.
BEGIN READ ONLY;
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name ~* '(punch_event|punch_pair|attendance_record|attendance_segment|day_classification|leave_request|leave_type|leave_tier|review|queue|daily_sheet|payroll_run|payslip)'
ORDER BY table_name, ordinal_position;
ROLLBACK;

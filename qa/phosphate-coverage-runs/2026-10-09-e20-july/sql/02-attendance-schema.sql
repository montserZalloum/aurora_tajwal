-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only schema inventory for attendance and classification state.
BEGIN READ ONLY;
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN (
    'punch_event','punch_pair','person','person_identifier','person_day_classification',
    'attendance_record','attendance_segment','attendance_day_approval','daily_sheet',
    'daily_sheet_entry','classification_run','classification_request','leave_request',
    'leave_type','leave_tier','payroll_run','payslip','payslip_line'
  )
ORDER BY table_name, ordinal_position;
ROLLBACK;

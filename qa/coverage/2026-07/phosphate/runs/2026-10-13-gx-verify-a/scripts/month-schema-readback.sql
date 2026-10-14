\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('daily_sheet', 'attendance_record', 'punch_event', 'punch_pair', 'approval_instance', 'approval_task')
ORDER BY table_name, ordinal_position;
ROLLBACK;

-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only classifier and derived attendance schema check.
BEGIN READ ONLY;
SELECT table_name FROM information_schema.tables
WHERE table_schema='public' AND table_type='BASE TABLE'
  AND table_name ~* '(segment|pair|classification|attendance|daily_sheet|biotime)'
ORDER BY table_name;
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema='public'
  AND table_name IN ('attendance_segment','attendance_record_segment','punch_pair','punch_event',
    'attendance_record','person_day_classification','classification_run','classification_request',
    'classification_coverage','classifier_version','device')
ORDER BY table_name, ordinal_position;
ROLLBACK;

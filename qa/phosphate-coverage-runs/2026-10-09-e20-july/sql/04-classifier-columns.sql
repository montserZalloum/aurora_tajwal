-- Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
-- Read-only fields for current classification and attendance derivation.
BEGIN READ ONLY;
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema='public'
  AND table_name IN ('day_classification','person_day_classification','classification_run',
    'classification_request','attendance_record','punch_pair','leave_type','leave_tier')
ORDER BY table_name, ordinal_position;
ROLLBACK;

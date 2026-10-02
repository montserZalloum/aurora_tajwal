SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema='public'
  AND table_name IN ('import_batch','punch_event','punch_pair','attendance_review_queue','review_queue_item','attendance_record')
ORDER BY table_name, ordinal_position;

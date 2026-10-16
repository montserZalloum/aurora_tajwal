BEGIN READ ONLY;
SELECT table_name, column_name
FROM information_schema.columns
WHERE table_name IN ('employment_contract', 'attendance_record', 'review_queue_item')
  AND column_name IN ('id', 'updated_at', 'effective_from', 'effective_to', 'employment_contract_id', 'entry_date',
    'period', 'subject_ref', 'evidence', 'created_at', 'status', 'kind')
ORDER BY table_name, ordinal_position;
ROLLBACK;

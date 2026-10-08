\pset pager off
SELECT kind, status, subject_ref->>'entry_date' AS entry_date, COUNT(*) AS row_count
FROM review_queue_item
WHERE site_id=(SELECT id FROM site WHERE code='QA-PHX-R04-S1')
  AND kind='unauthorised_overtime'
  AND COALESCE(subject_ref->>'entry_date','') LIKE '2026-07-%'
GROUP BY kind,status,subject_ref->>'entry_date'
ORDER BY status,entry_date;

SELECT kind, status, subject_ref->>'entry_date' AS entry_date, COUNT(*) AS row_count
FROM review_queue_item
WHERE site_id=(SELECT id FROM site WHERE code='QA-PHX-R04-S1')
  AND kind='unauthorised_overtime'
  AND subject_ref->>'entry_date'='2026-08-01'
GROUP BY kind,status,subject_ref->>'entry_date';

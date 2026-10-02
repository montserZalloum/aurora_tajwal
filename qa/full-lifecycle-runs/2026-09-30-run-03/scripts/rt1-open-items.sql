BEGIN READ ONLY;
SELECT current_database() AS database,
       substring(p.name_ar from '(QA-E0[1-4])') AS alias,
       q.id,
       q.kind,
       q.status,
       COALESCE(q.subject_ref->>'entry_date', q.subject_ref->>'date', q.evidence->>'date', e.entry_date_provisional::text) AS queue_date,
       e.source_row_no,
       e.cleaning_state,
       CASE WHEN e.id IS NULL THEN NULL ELSE EXISTS (
         SELECT 1 FROM punch_pair pp WHERE pp.in_event_id=e.id OR pp.out_event_id=e.id
       ) END AS event_paired
FROM review_queue_item q
LEFT JOIN punch_event e ON e.id=q.subject_ref->>'punch_event_id'
LEFT JOIN person p ON p.id=COALESCE(q.person_id,e.person_id)
WHERE q.site_id=(SELECT id FROM site WHERE code='QA-PHX-R03-S1')
  AND substring(p.name_ar from '(QA-E0[1-4])') IS NOT NULL
  AND q.status='open'
  AND (
    COALESCE(q.subject_ref->>'entry_date', q.subject_ref->>'date', q.evidence->>'date', e.entry_date_provisional::text) >= '2026-07-01'
    AND COALESCE(q.subject_ref->>'entry_date', q.subject_ref->>'date', q.evidence->>'date', e.entry_date_provisional::text) < '2026-08-01'
    OR COALESCE(q.subject_ref->>'entry_date', q.subject_ref->>'date', q.evidence->>'date', e.entry_date_provisional::text) = '2026-08-01'
  )
ORDER BY queue_date, q.kind, alias, q.id;
SELECT 'E04-Jul22-prior-run-item' AS marker,
       q.id, q.kind, q.status,
       COALESCE(q.subject_ref->>'entry_date', q.subject_ref->>'date', q.evidence->>'date', e.entry_date_provisional::text) AS queue_date
FROM review_queue_item q
LEFT JOIN punch_event e ON e.id=q.subject_ref->>'punch_event_id'
JOIN person p ON p.id=COALESCE(q.person_id,e.person_id)
WHERE q.site_id=(SELECT id FROM site WHERE code='QA-PHX-R03-S1')
  AND p.name_ar LIKE 'موظف اختبار QA-E04%'
  AND COALESCE(q.subject_ref->>'entry_date', q.subject_ref->>'date', q.evidence->>'date', e.entry_date_provisional::text)='2026-07-22';
ROLLBACK;

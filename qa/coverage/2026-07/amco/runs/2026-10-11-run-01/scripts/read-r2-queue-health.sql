SELECT q.kind, count(*) AS open,
       count(*) FILTER (WHERE ar.id IS NULL) AS no_record,
       count(*) FILTER (WHERE ar.id IS NOT NULL
         AND ar.employment_contract_id = q.subject_ref->>'employment_contract_id') AS current_record_contract,
       count(*) FILTER (WHERE ar.id IS NOT NULL
         AND ar.employment_contract_id <> q.subject_ref->>'employment_contract_id') AS changed_contract,
       min(q.detected_at) AS first_detected, max(q.detected_at) AS last_detected
  FROM review_queue_item q
  LEFT JOIN attendance_record ar ON ar.id = q.evidence->>'attendance_record_id'
 WHERE q.site_id = (SELECT id FROM site WHERE code='AMCO-HK-SITE')
   AND q.status <> 'resolved'
 GROUP BY q.kind ORDER BY q.kind;

SELECT q.kind, q.subject_ref->>'entry_date' AS entry_date, q.person_id,
       q.subject_ref->>'employment_contract_id' AS subject_contract,
       ar.employment_contract_id AS live_contract,
       q.evidence->>'attendance_record_id' AS attendance_record_id,
       q.evidence->>'unauthorised_seconds' AS unauthorised_seconds,
       q.detected_at
  FROM review_queue_item q
  LEFT JOIN attendance_record ar ON ar.id = q.evidence->>'attendance_record_id'
  LEFT JOIN employment_contract ec ON ec.id = q.subject_ref->>'employment_contract_id'
 WHERE q.kind='unauthorised_overtime' AND q.status <> 'resolved'
   AND q.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE')
 ORDER BY q.detected_at, q.id LIMIT 12;

-- PD-711: make an open over_20h_span review item carry the work date and any
-- identity available from its punch_pair. The subject key stays unchanged so
-- the existing one-open-item-per-pair de-duplication remains stable.
--
-- `punch_pair.entry_date` is the attendance date (the Asia/Amman date of the
-- first IN punch) used by readiness and PD-708. This migration changes only
-- review_queue_item projections/evidence; it does not change attendance.
UPDATE review_queue_item AS q
   SET evidence = q.evidence || jsonb_build_object('entry_date', to_char(pp.entry_date, 'YYYY-MM-DD')),
       person_id = COALESCE(q.person_id, pp.person_id),
       site_id = COALESCE(q.site_id, ib.site_id, ec.site_id),
       department_id = COALESCE(q.department_id, ec.department_id),
       updated_at = now()
  FROM punch_pair AS pp
  LEFT JOIN employment_contract AS ec
    ON ec.id = pp.employment_contract_id
   AND ec.legal_entity_id = pp.legal_entity_id
  LEFT JOIN import_batch AS ib
    ON ib.id = pp.import_batch_id
   AND ib.legal_entity_id = pp.legal_entity_id
 WHERE q.legal_entity_id = pp.legal_entity_id
   AND q.kind = 'over_20h_span'
   AND q.status <> 'resolved'
   AND q.subject_ref->>'punch_pair_id' = pp.id
   AND (
     q.evidence->>'entry_date' IS DISTINCT FROM to_char(pp.entry_date, 'YYYY-MM-DD')
     OR (q.person_id IS NULL AND pp.person_id IS NOT NULL)
     OR (q.site_id IS NULL AND COALESCE(ib.site_id, ec.site_id) IS NOT NULL)
     OR (q.department_id IS NULL AND ec.department_id IS NOT NULL)
   );

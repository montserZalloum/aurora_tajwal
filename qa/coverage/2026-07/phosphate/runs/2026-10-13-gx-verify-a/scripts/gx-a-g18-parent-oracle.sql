-- Independent PD-723 oracle: one contract department at the item's site on the
-- punch date, with effective_to exclusive. Does not call the product projection.
BEGIN READ ONLY;
WITH target AS (
  SELECT q.id, q.kind, q.status, q.person_id AS queue_person,
         q.department_id AS queue_department, q.site_id,
         q.evidence->>'entry_date' AS queue_date,
         p.person_id AS punch_person, p.entry_date_provisional AS punch_date,
         q.created_at AS queue_created_at,
         (SELECT min(s.resolved_at) FROM unresolved_badge_sighting s
          WHERE s.raw_badge = p.raw_badge AND s.device_serial = p.device_serial
            AND s.resolved_person_id = p.person_id AND s.status = 'mapped') AS mapping_at
  FROM review_queue_item q
  JOIN punch_event p ON p.id = q.subject_ref->>'punch_event_id'
                   AND p.legal_entity_id = q.legal_entity_id
  WHERE p.raw_badge = 'PHO-E20'
    AND q.kind = 'unpaired_punch'
    AND q.status IN ('open', 'deferred', 'escalated')
    AND p.entry_date_provisional IN ('2026-07-10', '2026-07-12', '2026-07-23')
), contracts AS (
  SELECT t.id, count(DISTINCT c.department_id) AS department_count,
         min(c.department_id) AS single_department
  FROM target t
  LEFT JOIN employment_contract c
    ON c.person_id = t.punch_person AND c.site_id = t.site_id
   AND c.effective_from <= t.punch_date
   AND (c.effective_to IS NULL OR t.punch_date < c.effective_to)
  GROUP BY t.id
)
SELECT json_build_object(
  'case', 'G-18 independent stored attribution read-back',
  'database', current_database(),
  'oracle', 'PD-723 dated contracts, effective_to exclusive, no product projection function',
  'rows', json_agg(json_build_object(
    'alias', 'E20', 'date', t.punch_date, 'kind', t.kind, 'status', t.status,
    'person_matches_punch', t.queue_person IS NOT DISTINCT FROM t.punch_person,
    'effective_department_count', c.department_count,
    'department_matches_contracts', t.queue_department IS NOT DISTINCT FROM
       CASE WHEN c.department_count = 1 THEN c.single_department ELSE NULL END,
    'work_date_matches_punch', t.queue_date = t.punch_date::text,
    'mapped_sighting_present', t.mapping_at IS NOT NULL,
    'queue_predated_identity_mapping', t.queue_created_at < t.mapping_at
  ) ORDER BY t.punch_date)
)
FROM target t JOIN contracts c USING (id);
ROLLBACK;

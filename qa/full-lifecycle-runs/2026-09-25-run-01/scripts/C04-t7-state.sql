SELECT jsonb_pretty(jsonb_build_object(
  'period', (
    SELECT jsonb_agg(jsonb_build_object('status', ap.status, 'proposed', ap.proposed_by IS NOT NULL, 'approved', ap.approved_by IS NOT NULL))
    FROM accounting_period ap JOIN department d ON d.id=ap.department_id
    WHERE d.code='QA-PHX-D1' AND ap.year_month='2026-07'
  ),
  'ot_counts', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object('status', q.status, 'resolution_kind', q.resolution_kind, 'blocks_close', q.blocks_close, 'count', q.count) ORDER BY q.status), '[]'::jsonb)
    FROM (
      SELECT ri.status, ri.resolution_kind, ri.blocks_close, count(*)
      FROM review_queue_item ri
      WHERE ri.department_id=(SELECT d.id FROM department d WHERE d.code='QA-PHX-D1')
        AND ri.period='2026-07' AND ri.kind='unauthorised_overtime'
      GROUP BY ri.status, ri.resolution_kind, ri.blocks_close
    ) q
  ),
  'target', (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'alias', CASE WHEN p.name_ar LIKE '%QA-E03%' THEN 'QA-E03' END,
      'entry_date', COALESCE(ar.entry_date::text, ri.subject_ref->>'entry_date'),
      'status', ri.status,
      'resolution_kind', ri.resolution_kind,
      'blocks_close', ri.blocks_close
    )), '[]'::jsonb)
    FROM review_queue_item ri
    JOIN person p ON p.id=ri.person_id
    LEFT JOIN attendance_record ar ON ar.id=ri.subject_ref->>'attendance_record_id'
    WHERE ri.department_id=(SELECT d.id FROM department d WHERE d.code='QA-PHX-D1')
      AND ri.period='2026-07' AND ri.kind='unauthorised_overtime'
      AND p.name_ar LIKE '%QA-E03%'
      AND COALESCE(ar.entry_date::text, ri.subject_ref->>'entry_date')='2026-07-23'
  )
));

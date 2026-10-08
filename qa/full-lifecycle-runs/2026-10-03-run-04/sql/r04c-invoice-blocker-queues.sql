SELECT json_build_object(
  'database', current_database(),
  'billingRunId', '01M43S2VWM1X8WA1H9MHR7MK45',
  'runLines', (
    SELECT json_build_object(
      'all', count(*)::int,
      'held', count(*) FILTER (WHERE status = 'held')::int,
      'noRate', count(*) FILTER (WHERE hold_reason = 'no_rate')::int,
      'billable', count(*) FILTER (WHERE billable)::int,
      'amountTotal', sum(amount)::numeric(18,2)::text
    )
    FROM billing_line WHERE run_id = '01M43S2VWM1X8WA1H9MHR7MK45'
  ),
  'openQueueByKind', (
    SELECT COALESCE(json_agg(json_build_object('kind', kind, 'openCount', open_count)
      ORDER BY kind), '[]'::json)
    FROM (
      SELECT q.kind, count(DISTINCT q.id)::int AS open_count
      FROM review_queue_item q
      JOIN billing_line bl
        ON bl.legal_entity_id = q.legal_entity_id
       AND bl.status <> 'void'
       AND (
         (q.kind = 'midnight_ph_choice'
          AND q.subject_ref ->> 'attendance_record_id' = bl.attendance_record_id)
         OR
         (q.kind = 'unauthorised_overtime'
          AND q.subject_ref ->> 'employment_contract_id' = bl.employment_contract_id
          AND q.subject_ref ->> 'entry_date' = bl.entry_date::text)
       )
      WHERE q.status <> 'resolved'
        AND q.kind = ANY(ARRAY['midnight_ph_choice', 'unauthorised_overtime']::text[])
        AND bl.id IN (SELECT id FROM billing_line WHERE run_id = '01M43S2VWM1X8WA1H9MHR7MK45')
      GROUP BY q.kind
    ) grouped
  ),
  'openQueueItems', (
    SELECT COALESCE(json_agg(json_build_object(
      'id', q.id, 'kind', q.kind, 'status', q.status, 'subjectRef', q.subject_ref,
      'matchingLineIds', q.matching_line_ids
    ) ORDER BY q.kind, q.id), '[]'::json)
    FROM (
      SELECT q.id, q.kind, q.status, q.subject_ref,
        array_agg(DISTINCT bl.id ORDER BY bl.id) AS matching_line_ids
      FROM review_queue_item q
      JOIN billing_line bl
        ON bl.legal_entity_id = q.legal_entity_id
       AND bl.status <> 'void'
       AND (
         (q.kind = 'midnight_ph_choice'
          AND q.subject_ref ->> 'attendance_record_id' = bl.attendance_record_id)
         OR
         (q.kind = 'unauthorised_overtime'
          AND q.subject_ref ->> 'employment_contract_id' = bl.employment_contract_id
          AND q.subject_ref ->> 'entry_date' = bl.entry_date::text)
       )
      WHERE q.status <> 'resolved'
        AND q.kind = ANY(ARRAY['midnight_ph_choice', 'unauthorised_overtime']::text[])
        AND bl.id IN (SELECT id FROM billing_line WHERE run_id = '01M43S2VWM1X8WA1H9MHR7MK45')
      GROUP BY q.id, q.kind, q.status, q.subject_ref
    ) q
  )
)::text;

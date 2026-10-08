\echo 'QA-E03 source punches from the main BioTime import'
SELECT pe.source_row_no, pe.punched_at AT TIME ZONE 'Asia/Amman' AS local_punched_at,
       pe.punch_state, pe.person_id, pe.resolution_status, pe.resolution_reason,
       pe.cleaning_state
 FROM punch_event pe
 WHERE pe.person_id = '01M41ENXT2HDADQ2VE2K1NY6MD'
   AND pe.entry_date_provisional IN
       (DATE '2026-07-13', DATE '2026-07-14', DATE '2026-07-27', DATE '2026-07-28')
 ORDER BY pe.punched_at, pe.source_row_no;

\echo 'QA-E03 pairs on oracle rest-work dates'
SELECT pp.id AS pair_id, pp.entry_date, pp.pairing_method, pp.duration_seconds,
       pp.person_id, pp.employment_contract_id, pp.superseded_by_pair_id,
       pp.held_by_item_id, pp.origin, pp.in_at AT TIME ZONE 'Asia/Amman' AS local_in,
       pp.out_at AT TIME ZONE 'Asia/Amman' AS local_out
 FROM punch_pair pp
 WHERE pp.person_id = '01M41ENXT2HDADQ2VE2K1NY6MD'
   AND pp.entry_date IN (DATE '2026-07-13', DATE '2026-07-14', DATE '2026-07-27', DATE '2026-07-28')
 ORDER BY pp.entry_date, pp.created_at;

\echo 'QA-E03 attendance records and current day classifications on those dates'
SELECT ar.entry_date, ar.id AS record_id, ar.punch_pair_id,
       ar.device_seconds, ar.payable_seconds, ar.source_flag,
       dc.roster_day_kind, dc.actual_seconds, dc.basic_seconds,
       dc.overtime_seconds, dc.rest_day_seconds, dc.unauthorised_overtime_seconds
  FROM attendance_record ar
  LEFT JOIN LATERAL (
    SELECT d.roster_day_kind, d.actual_seconds, d.basic_seconds,
           d.overtime_seconds, d.rest_day_seconds, d.unauthorised_overtime_seconds
      FROM day_classification d
     WHERE d.attendance_record_id = ar.id
     ORDER BY d.computed_at DESC
     LIMIT 1
  ) dc ON true
 WHERE ar.employment_contract_id = '01M41G1C53W2YAJCWCXG29ECZX'
   AND ar.entry_date IN (DATE '2026-07-13', DATE '2026-07-14', DATE '2026-07-27', DATE '2026-07-28')
 ORDER BY ar.entry_date;

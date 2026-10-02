import { read, save } from './lib.ts'
const out=read('RT2-b2-baseline',`SELECT json_build_object(
  'pair',(SELECT row_to_json(x) FROM (
    SELECT pp.id,pp.entry_date,pp.in_at,pp.out_at,pp.duration_seconds,pp.pairing_method,pp.in_event_id,pp.out_event_id,pp.superseded_by_pair_id,
      ie.source_row_no in_import_row,oe.source_row_no out_import_row
    FROM punch_pair pp JOIN person p ON p.id=pp.person_id
    LEFT JOIN punch_event ie ON ie.id=pp.in_event_id LEFT JOIN punch_event oe ON oe.id=pp.out_event_id
    WHERE p.name_ar LIKE '%QP1-E04%' AND pp.entry_date=DATE '2026-07-25' ORDER BY pp.created_at DESC LIMIT 1
  ) x),
  'record',(SELECT row_to_json(x) FROM (SELECT ar.entry_date,ar.device_seconds,ar.payable_seconds,ar.punch_pair_id,ar.manual_in_at,ar.manual_out_at,ar.source_flag FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND ar.entry_date=DATE '2026-07-25') x),
  'day',(SELECT row_to_json(x) FROM (SELECT c.roster_day_kind,c.actual_seconds,c.basic_seconds,c.overtime_seconds,c.rest_day_seconds,c.holiday_seconds FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND c.entry_date=DATE '2026-07-25') x)
)`)
save('B2-prep',out)
console.log(JSON.stringify(out))

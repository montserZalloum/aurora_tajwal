import { read, save } from './lib.ts'
const result = read('RT2-a2-prep', `SELECT json_build_object(
  'roster',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.date),'[]'::json) FROM (
    SELECT pd.date,pd.day_kind,pd.seconds FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id
    JOIN pattern_day pd ON pd.roster_pattern_id=pa.roster_pattern_id
    WHERE p.name_ar LIKE '%QP1-E01%' AND pd.date BETWEEN DATE '2026-06-16' AND DATE '2026-06-18'
    AND pa.valid_from<=pd.date AND (pa.valid_to IS NULL OR pd.date<pa.valid_to)
  ) x),
  'source_pair',(SELECT row_to_json(x) FROM (
    SELECT pp.entry_date,pp.in_at,pp.out_at,pp.duration_seconds,pp.pairing_method,
      ie.source_row_no in_source_row,oe.source_row_no out_source_row
    FROM punch_pair pp JOIN person p ON p.id=pp.person_id
    LEFT JOIN punch_event ie ON ie.id=pp.in_event_id LEFT JOIN punch_event oe ON oe.id=pp.out_event_id
    WHERE p.name_ar LIKE '%QP1-E01%' AND pp.entry_date=DATE '2026-07-08'
    ORDER BY pp.created_at DESC LIMIT 1
  ) x)
)`)
save('A2-prep',result)
console.log(JSON.stringify(result))

import { actor,config,read,save } from '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01/fix-retest-2/scripts/lib.ts'
const sql=read('R3-094-outcome',`SELECT json_build_object(
 'pairs',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.created_at),'[]'::json) FROM (SELECT pp.id,pp.in_at,pp.out_at,pp.entry_date,pp.duration_seconds,pp.pairing_method,pp.in_event_id,pp.out_event_id,pp.superseded_by_pair_id,pp.created_at FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND pp.entry_date=DATE '2026-07-25') x),
 'punches',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.punched_at),'[]'::json) FROM (SELECT pe.id,pe.punched_at,pe.punch_state,pe.cleaning_state FROM punch_event pe JOIN person p ON p.id=pe.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND pe.id IN ('01M3Q2961MMD66D24ZYCWT0A0Z','01M3Q2961MEFN0TT2868F9S7SF')) x),
 'record',(SELECT row_to_json(x) FROM (SELECT ar.entry_date,ar.version,ar.device_seconds,ar.payable_seconds,ar.manual_in_at,ar.manual_out_at,ar.source_flag,ar.punch_pair_id FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND ar.entry_date=DATE '2026-07-25') x),
 'day',(SELECT row_to_json(x) FROM (SELECT c.entry_date,c.roster_day_kind,c.actual_seconds,c.basic_seconds,c.overtime_seconds,c.rest_day_seconds,c.holiday_seconds FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND c.entry_date=DATE '2026-07-25') x),
 'dayRowCount',(SELECT count(*) FROM day_classification c JOIN person p ON p.id=c.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND c.entry_date=DATE '2026-07-25'),
 'effectivePairCount',(SELECT count(*) FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE p.name_ar LIKE '%QP1-E04%' AND pp.entry_date=DATE '2026-07-25' AND pp.superseded_by_pair_id IS NULL)
)`)
save('R3-094-result',{case:'R3-094',sql})
console.log(JSON.stringify({case:'R3-094',sql}))

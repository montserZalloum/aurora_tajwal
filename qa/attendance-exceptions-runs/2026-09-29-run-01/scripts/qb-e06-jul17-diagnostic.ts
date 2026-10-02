import {openActor,readSql,writeJson} from './qb-lib.ts'
const s=await openActor('U-140')
try{
const v=readSql('QB42-E06-July17-diagnostic',`SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.source_row_no),'[]'::json) FROM (
SELECT pe.source_row_no,pe.punched_at,pe.punch_state,pe.cleaning_state,pe.resolution_status,pe.resolution_reason,pp.id IS NOT NULL as used_in_pair
FROM punch_event pe JOIN import_batch b ON b.id=pe.import_batch_id
LEFT JOIN punch_pair pp ON pp.in_event_id=pe.id OR pp.out_event_id=pe.id
WHERE b.source_file_name='QP1-batch-1-july.xlsx' AND pe.source_row_no IN (28,29,30,31)) x`,s.config)
writeJson('QB42-E06-July17-diagnostic.json',v);console.log(JSON.stringify(v))
}finally{await s.close()}

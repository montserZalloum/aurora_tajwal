import {assertGuardedDatabase,loadConfig} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/index.js'
import {readSql,writeJson} from './qb-lib.ts'
const config=loadConfig();assertGuardedDatabase(config)
if(config.expectedDb!=='tajwal_qa_att_r01')throw new Error('wrong QP1 database')
const rows=readSql('QB51-unpaired-search',`SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.punched_at),'[]'::json) FROM (
    SELECT substring(p.name_ar from 'QP1-E0[1-6]') alias,pe.id event_id,b.source_file_name batch,
      pe.source_row_no,pe.punched_at,pe.punch_state,pe.cleaning_state,
      CASE WHEN pp.id IS NULL THEN false ELSE true END paired
    FROM punch_event pe JOIN import_batch b ON b.id=pe.import_batch_id
    JOIN person p ON p.id=pe.person_id
    LEFT JOIN punch_pair pp ON pp.in_event_id=pe.id OR pp.out_event_id=pe.id
    WHERE b.source_file_name IN ('QP1-batch-1-july.xlsx','QP1-batch-2-derived-june.xlsx')
      AND p.name_ar LIKE '%QP1-E0%'
  ) x`,config)
writeJson('QB51-unpaired-search.json',rows)
console.log(JSON.stringify({rows:(rows as any[]).length,unpaired:(rows as any[]).filter(x=>!x.paired&&x.cleaning_state==='kept').length}))

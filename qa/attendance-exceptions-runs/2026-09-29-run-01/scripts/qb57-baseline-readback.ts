import {assertGuardedDatabase,loadConfig} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/index.js'
import {readSql,writeJson} from './qb-lib.ts'
const c=loadConfig();assertGuardedDatabase(c)
if(c.expectedDb!=='tajwal_qa_att_r01_b_baseline'||c.apiPort!==3701||c.appPort!==4874)throw new Error('baseline guard mismatch')
const result=readSql('QB57-baseline-undecided',`SELECT json_build_object(
  'choices',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.id),'[]'::json) FROM (
    SELECT substring(p.name_ar from 'QP1-E0[1-6]') alias,r.id,r.kind,r.status,r.blocks_close,r.subject_ref
    FROM review_queue_item r JOIN person p ON p.id=r.person_id
    WHERE p.name_ar LIKE '%QP1-E0%' AND r.kind='midnight_ph_choice') x)
)`,c)
writeJson('QB57-baseline-undecided.json',result)
console.log(JSON.stringify(result))

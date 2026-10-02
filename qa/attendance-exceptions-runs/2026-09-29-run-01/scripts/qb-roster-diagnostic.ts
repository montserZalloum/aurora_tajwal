import {openActor,readSql,writeJson} from './qb-lib.ts'
const s=await openActor('U-140')
try{
const v=readSql('QB40-roster-diagnostic',`SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.entry_date),'[]'::json) FROM (
SELECT substring(p.name_ar from 'QP1-E0[1-6]') alias,c.entry_date,c.roster_day_kind,c.roster_seconds,c.actual_seconds,c.basic_seconds,c.overtime_seconds
FROM day_classification c JOIN person p ON p.id=c.person_id
WHERE (p.name_ar LIKE '%QP1-E02%' OR p.name_ar LIKE '%QP1-E03%' OR p.name_ar LIKE '%QP1-E04%' OR p.name_ar LIKE '%QP1-E06%')
AND c.entry_date IN ('2026-07-05','2026-07-06','2026-07-12','2026-07-17','2026-07-20','2026-07-26','2026-07-27')) x`,s.config)
writeJson('QB40-roster-diagnostic.json',v);console.log(JSON.stringify(v))
}finally{await s.close()}

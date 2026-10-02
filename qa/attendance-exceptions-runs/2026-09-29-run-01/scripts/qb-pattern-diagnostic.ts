import {openActor,readSql,writeJson} from './qb-lib.ts'
const s=await openActor('U-140')
try{
const v=readSql('QB41-pattern-diagnostic',`SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.date,x.pattern),'[]'::json) FROM (
SELECT substring(p.name_ar from 'QP1-E0[1-6]') alias,pd.date,rp.code pattern,rp.period_start,rp.period_end,pd.day_kind,pd.seconds
FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id JOIN pattern_day pd ON pd.roster_pattern_id=rp.id
WHERE (p.name_ar LIKE '%QP1-E02%' OR p.name_ar LIKE '%QP1-E03%' OR p.name_ar LIKE '%QP1-E04%' OR p.name_ar LIKE '%QP1-E06%')
AND pd.date IN ('2026-07-05','2026-07-06','2026-07-12','2026-07-17','2026-07-20','2026-07-26','2026-07-27')) x`,s.config)
writeJson('QB41-pattern-diagnostic.json',v);console.log(JSON.stringify(v))
}finally{await s.close()}

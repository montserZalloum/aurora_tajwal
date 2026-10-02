import {assertGuardedDatabase,loadConfig} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/index.js'
import {readSql,writeJson} from './qb-lib.ts'
const config=loadConfig();assertGuardedDatabase(config)
if(config.expectedDb!=='tajwal_qa_att_r01')throw new Error('wrong QP1 database')
const rows=readSql('QB50-assigned-pattern-days',`SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.date),'[]'::json) FROM (
    SELECT substring(p.name_ar from 'QP1-E0[1-6]') alias,pd.date,pd.day_kind,pd.seconds,rp.code pattern
    FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id
    JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
    JOIN pattern_day pd ON pd.roster_pattern_id=rp.id
    WHERE (p.name_ar LIKE '%QP1-E02%' OR p.name_ar LIKE '%QP1-E04%')
      AND pd.date BETWEEN '2026-07-01' AND '2026-07-31'
      AND pd.date >= pa.valid_from AND (pa.valid_to IS NULL OR pd.date <= pa.valid_to)
  ) x`,config)
writeJson('QB50-assigned-pattern-days.json',rows)
console.log(JSON.stringify({rows:(rows as any[]).length}))

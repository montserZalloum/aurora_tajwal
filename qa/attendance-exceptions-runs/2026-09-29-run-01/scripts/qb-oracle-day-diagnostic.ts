import {openActor,readSql,writeJson} from './qb-lib.ts'
const s=await openActor('U-140')
try{
const rows=readSql('QB39-oracle-day-diagnostic',`SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.entry_date),'[]'::json) FROM (
SELECT substring(p.name_ar from 'QP1-E0[1-6]') alias,c.entry_date,c.actual_seconds,c.basic_seconds,c.overtime_seconds,c.rest_day_seconds,c.holiday_seconds,ar.device_seconds,ar.payable_seconds
FROM day_classification c JOIN person p ON p.id=c.person_id JOIN attendance_record ar ON ar.id=c.attendance_record_id
WHERE p.name_ar LIKE '%QP1-E0%' AND c.entry_date BETWEEN '2026-07-01' AND '2026-07-31') x`,s.config)
writeJson('QB39-oracle-day-diagnostic.json',rows)
console.log((rows as any[]).length)
}finally{await s.close()}

import { openActor, readSql, writeJson } from './qb-lib.ts'
const session = await openActor('U-140')
try {
  const sql = `WITH d AS (
    SELECT substring(p.name_ar from 'QP1-E0[1-6]') alias, c.entry_date,
      c.roster_day_kind, c.actual_seconds, c.basic_seconds, c.overtime_seconds,
      c.rest_day_seconds, c.holiday_seconds, c.ph_allowance_seconds,
      c.midnight_split_applied, c.midnight_split_source,
      ar.device_seconds, ar.payable_seconds, ar.status
    FROM day_classification c JOIN person p ON p.id=c.person_id
    JOIN attendance_record ar ON ar.id=c.attendance_record_id
    WHERE p.name_ar LIKE '%QP1-E0%' AND c.entry_date BETWEEN '2026-06-01' AND '2026-07-31'
  ) SELECT json_build_object(
    'june15to18',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.entry_date),'[]'::json) FROM d x WHERE entry_date BETWEEN '2026-06-15' AND '2026-06-18'),
    'allHoliday',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.entry_date),'[]'::json) FROM d x WHERE holiday_seconds>0 OR ph_allowance_seconds>0),
    'phantom',(SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.entry_date),'[]'::json) FROM d x WHERE entry_date NOT IN ('2026-06-16','2026-06-17') AND (holiday_seconds>0 OR ph_allowance_seconds>0)),
    'counts',(SELECT json_build_object('classified',count(*),'holidayRows',count(*) FILTER (WHERE holiday_seconds>0),'julyHolidayRows',count(*) FILTER (WHERE entry_date BETWEEN '2026-07-01' AND '2026-07-31' AND holiday_seconds>0)) FROM d)
  )`
  const result = readSql('QB06-PH-phantom-scan', sql, session.config)
  writeJson('QB06-PH-phantom-scan.json', result)
  console.log(JSON.stringify(result,null,2))
} finally { await session.close() }

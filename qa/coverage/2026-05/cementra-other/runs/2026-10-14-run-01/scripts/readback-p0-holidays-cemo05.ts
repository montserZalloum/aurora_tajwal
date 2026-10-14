import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const expected = 'tajwal_qa_cemo05_202605'
if (config.expectedDb !== expected || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new Error('CEMO05 p0 holiday readback requires the guarded working database and 3610/4783 ports.')
}
const raw = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'calendarCount2026', (SELECT count(*) FROM holiday_calendar WHERE year=2026),
    'calendars2026', COALESCE((
      SELECT json_agg(json_build_object('id',hc.id,'legalEntityId',hc.legal_entity_id,'year',hc.year,
        'dates',COALESCE((SELECT json_agg(json_build_object('date',h.date::text,'name',h.name_ar,'confirmed',h.confirmed_at IS NOT NULL)
          ORDER BY h.date,h.id) FROM holiday h WHERE h.calendar_id=hc.id
          AND h.date BETWEEN make_date(2026,5,1) AND make_date(2026,5,31)),'[]'::json))
        ORDER BY hc.legal_entity_id,hc.id)
      FROM holiday_calendar hc WHERE hc.year=2026
    ),'[]'::json),
    'siteApplicabilityAtP0', 'the Cementra Other site did not yet exist in p0'
  )::text
`, { name: 'cemo05-p0-may-holiday-calendar', config })
const readback = JSON.parse(raw.result.trim()) as { database: string; calendarCount2026: number; calendars2026: unknown[] }
if (raw.database !== expected || readback.database !== expected) throw new Error(`CEMO05 p0 holiday query used ${raw.database}; expected ${expected}.`)
const output = path.join(config.runDir, 'data/cemo05-p0-holiday-calendar.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(readback, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`CEMO05 P0 HOLIDAY READBACK ${JSON.stringify({ database: readback.database, calendars2026: readback.calendarCount2026, output: 'data/cemo05-p0-holiday-calendar.json' })}\n`)

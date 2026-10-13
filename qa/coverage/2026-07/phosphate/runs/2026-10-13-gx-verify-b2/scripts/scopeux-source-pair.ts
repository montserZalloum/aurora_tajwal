import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'Source-clock lookup refuses a non-b2 database.')
const sql = `
  SELECT json_build_object(
    'entryDate', to_char(source.entry_date, 'YYYY-MM-DD'),
    'inAt', source.in_at,
    'outAt', source.out_at,
    'durationSeconds', source.duration_seconds,
    'sourceEventsPresent', source.in_event_id IS NOT NULL AND source.out_event_id IS NOT NULL
  )::text
  FROM (
    SELECT DISTINCT p.entry_date, p.in_event_id, p.out_event_id, p.duration_seconds,
      to_char(p.in_at AT TIME ZONE 'Asia/Amman', 'HH24:MI:SS') AS in_at,
      to_char(p.out_at AT TIME ZONE 'Asia/Amman', 'HH24:MI:SS') AS out_at
    FROM punch_pair p
    JOIN employment_contract ec ON ec.id = p.employment_contract_id
    JOIN department d ON d.id = ec.department_id
    JOIN site s ON s.id = d.site_id
    JOIN punch_event pin ON pin.id = p.in_event_id AND pin.punched_at = p.in_event_punched_at
    JOIN punch_event pout ON pout.id = p.out_event_id AND pout.punched_at = p.out_event_punched_at
    WHERE s.name_ar = 'الفوسفات — الشيدية'
      AND d.name_ar = 'الفوسفات'
      AND p.entry_date = DATE '2026-07-07'
      AND p.out_at IS NOT NULL
  ) source
  ORDER BY source.duration_seconds, source.in_at, source.out_at
  LIMIT 1
`
const result = readonlyQuery(sql, { name: 'scopeux-authentic-july-device-clock-pair', config }).result.trim()
if (!result) throw new HarnessError('CONFIGURATION', 'No authentic paired device clocks are available in the July Phosphate source.')
const pair = JSON.parse(result) as { entryDate: string; inAt: string; outAt: string; durationSeconds: number; sourceEventsPresent: boolean }
if (!pair.sourceEventsPresent || !/^[0-2]\d:[0-5]\d:[0-5]\d$/.test(pair.inAt) || !/^[0-2]\d:[0-5]\d:[0-5]\d$/.test(pair.outAt)) {
  throw new HarnessError('CONFIGURATION', 'The selected source pair does not carry full second-precision device timestamps.')
}
const output = path.join(config.runDir, 'data/scopeux-source-pair.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify({ source: 'July Phosphate paired device events', ...pair, controlDate: '2026-07-07', copiedWithoutClockChanges: true }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write('PASS: selected an authentic July Phosphate event-backed pair with second-precision clocks; identity columns were not selected.\n')

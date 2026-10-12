import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== (process.env.TAD_RUN_DB ?? 'tajwal_qa_tadamon_202607') || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new HarnessError('CONFIGURATION', 'Tadamon post-mapping readback requires the guarded working DB and 3570/4743 stack.')
}
const raw = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'device_sightings', COALESCE((
      SELECT json_agg(json_build_object('status', status, 'count', row_count) ORDER BY status)
      FROM (SELECT status, count(*)::int AS row_count FROM unresolved_badge_sighting WHERE device_serial='TADAMON-SYNTH-01' GROUP BY status) sightings
    ), '[]'::json),
    'punch_events', (SELECT count(*)::int FROM punch_event WHERE device_serial='TADAMON-SYNTH-01'),
    'punch_pairs', (SELECT count(*)::int FROM punch_pair pp WHERE pp.import_batch_id IN (
      SELECT ib.id FROM import_batch ib JOIN device d ON d.id=ib.device_id WHERE d.serial='TADAMON-SYNTH-01'
    )),
    'attendance_records', (SELECT count(*)::int FROM attendance_record ar WHERE ar.site_id=(SELECT id FROM site WHERE name_ar='تضامن' ORDER BY id LIMIT 1)),
    'queue_by_kind_status', COALESCE((
      SELECT json_agg(json_build_object('kind', kind, 'status', status, 'count', row_count) ORDER BY kind, status)
      FROM (SELECT kind, status, count(*)::int AS row_count FROM review_queue_item GROUP BY kind, status) queues
    ), '[]'::json)
  )::text
`, { name: 'tadamon-post-mapping-readback', config }).result.trim()
const result = JSON.parse(raw) as Record<string, unknown>
if (result.database !== config.expectedDb) throw new HarnessError('DATABASE', 'Tadamon post-mapping readback database identity mismatch.')
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-post-mapping-readback.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result)}\n`)

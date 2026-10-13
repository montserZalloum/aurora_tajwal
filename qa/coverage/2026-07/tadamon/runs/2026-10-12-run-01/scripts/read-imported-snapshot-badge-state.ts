import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_tadamon_202607_snap_imported') {
  throw new Error(`Imported snapshot badge-state read refused for ${config.expectedDb}.`)
}
const raw = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),
    'sightings',(SELECT count(*) FROM unresolved_badge_sighting WHERE device_serial='TADAMON-SYNTH-01'),
    'open',(SELECT count(*) FROM unresolved_badge_sighting WHERE device_serial='TADAMON-SYNTH-01' AND status='open'),
    'mapped',(SELECT count(*) FROM unresolved_badge_sighting WHERE device_serial='TADAMON-SYNTH-01' AND status='mapped'),
    'statuses',(SELECT COALESCE(json_agg(json_build_object('status',status,'count',n) ORDER BY status),'[]'::json)
                  FROM (SELECT status,count(*)::int AS n FROM unresolved_badge_sighting WHERE device_serial='TADAMON-SYNTH-01' GROUP BY status) q)
  )::text
`, { name: 'tadamon-imported-snapshot-badge-state', config }).result.trim()
const databases = readonlyQuery(`
  SELECT COALESCE(json_agg(datname ORDER BY datname),'[]'::json)::text
    FROM pg_database
   WHERE datname LIKE 'tajwal_qa_tadamon_202607%'
`, { name: 'tadamon-database-inventory-before-stage1-smoke', config }).result.trim()
process.stdout.write(`${JSON.stringify({ badge_state: JSON.parse(raw), databases: JSON.parse(databases) })}\n`)

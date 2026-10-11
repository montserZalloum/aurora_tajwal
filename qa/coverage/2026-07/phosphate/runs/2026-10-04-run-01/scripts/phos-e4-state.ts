import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('E-4 readback refuses a non-Phosphate QA database.')
const restaurant = process.env.PHOS_RESTAURANT_SERIAL?.trim() ?? ''
const karaj = process.env.PHOS_KARAJ_SERIAL?.trim() ?? ''
if (!restaurant || !karaj) throw new Error('Pass the two device serials in the local process environment.')
const aliases = ['E04', 'E05', 'E12', 'E16', 'E18', 'E20', 'E25', 'E27', 'E37', 'E39', 'E40']
const badges = aliases.map((alias) => `'PHO-${alias}'`).join(',')
const result = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'alias', regexp_replace(raw_badge, '^PHO-', ''),
    'deviceRole', CASE device_serial WHEN '${restaurant}' THEN 'Restaurant' WHEN '${karaj}' THEN 'Karaj' END,
    'status', status,
    'punchCount', punch_count
  ) ORDER BY raw_badge, device_serial), '[]'::json)
  FROM unresolved_badge_sighting
  WHERE raw_badge IN (${badges}) AND device_serial IN ('${restaurant}', '${karaj}')
`, { name: 'phos-e4-state', config })
process.stdout.write(`${result.result}\n`)

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type RegisteredPerson = { alias: string; jobNumber: string }
const config = loadConfig()
const expectedDb = 'tajwal_qa_tadamon_202607_r2'
if (config.expectedDb !== expectedDb) throw new Error(`SS diagnostic refused for ${config.expectedDb}.`)
const people = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const aliases = people.map(({ alias, jobNumber }) => `('${alias.replaceAll("'", "''")}','${jobNumber.replaceAll("'", "''")}')`).join(',')
const raw = readonlyQuery(`
  WITH aliases(alias, job_number) AS (VALUES ${aliases})
  SELECT json_build_object(
    'database', current_database(),
    'july_effective_bounds', COALESCE((
      SELECT json_agg(to_jsonb(b) ORDER BY b.valid_from)
      FROM ss_wage_bound b
      WHERE b.valid_from <= DATE '2026-07-01'
        AND (b.valid_to IS NULL OR b.valid_to > DATE '2026-07-01')
    ), '[]'::json),
    'july_assessments', COALESCE((
      SELECT json_agg(json_build_object('alias', a.alias, 'person_ss_enrolled',p.ss_enrolled,
        'registered_wage',p.ss_registered_wage::text,'assessment',to_jsonb(sa)) ORDER BY a.alias)
      FROM ss_assessment sa
      JOIN person p ON p.id=sa.person_id
      JOIN aliases a ON a.job_number=p.master_job_number
      WHERE sa.year_month='2026-07'
    ), '[]'::json)
  )::text
`, { name: 'tadamon-r2-ss-assessment-and-bounds-readback', config }).result.trim()
if (!raw) throw new Error('SS diagnostic returned no row.')
const output = JSON.parse(raw) as { database: string; july_effective_bounds: unknown[]; july_assessments: unknown[] }
if (output.database !== expectedDb) throw new Error(`SS diagnostic database mismatch: ${output.database}.`)
const outputPath = path.join(config.runDir, 'data/stage1-r2-ss-assessment-and-bounds-readback.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(JSON.stringify({ database: output.database, active_bound_rows: output.july_effective_bounds.length, july_assessment_rows: output.july_assessments.length, output: outputPath }) + '\n')

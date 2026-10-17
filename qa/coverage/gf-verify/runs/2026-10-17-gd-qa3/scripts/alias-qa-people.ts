import { readFileSync } from 'node:fs'
import path from 'node:path'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

type AliasPerson = { alias: string; personId: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (!config.expectedDb?.startsWith('tajwal_qa_gdv3_')) throw new HarnessError('CONFIGURATION', 'Person aliasing is restricted to this lane’s QA clones.')
const mapPath = path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01/data/registered-people.json')
const aliases = JSON.parse(readFileSync(mapPath, 'utf8')) as AliasPerson[]
if (aliases.length !== 42 || aliases.some((row, index) => row.alias !== `N${String(index + 1).padStart(2, '0')}`)) {
  throw new HarnessError('CONFIGURATION', 'Maint May alias map did not contain exactly N01–N42.')
}
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`
const values = aliases.map((row) => `(${literal(row.personId)}::text,${literal(row.alias)}::text)`).join(',')
const result = JSON.parse(executePsql(config, `
  BEGIN;
  UPDATE person AS p
     SET name_ar=v.alias, name_en=v.alias, master_job_number=v.alias
    FROM (VALUES ${values}) AS v(person_id,alias)
   WHERE p.id=v.person_id;
  COMMIT;
  SELECT json_build_object(
    'people',count(*)::int,
    'aliased',count(*) FILTER (WHERE name_ar=master_job_number AND name_en=master_job_number AND master_job_number ~ '^N[0-9]{2}$')::int
  )::text
    FROM person
`, { applicationName: 'tajwal-gdqa3-alias-only-clone' })) as { people: number; aliased: number }
if (result.people !== 42 || result.aliased !== 42) throw new HarnessError('DATABASE', 'Clone-only person alias verification failed.')
process.stdout.write(`${JSON.stringify({ database: config.expectedDb, people: result.people, aliases: 'N01–N42', sourceDatabaseChanged: false })}\n`)

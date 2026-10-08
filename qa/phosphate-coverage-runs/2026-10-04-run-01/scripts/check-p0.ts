import { writeFileSync } from 'node:fs'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.ts'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.ts'

const config = loadConfig()
const query = `SELECT json_build_object(
  'database', current_database(),
  'accounts', (SELECT count(*) FROM user_account),
  'clients', (SELECT count(*) FROM client),
  'persons', (SELECT count(*) FROM person),
  'data_scopes', (SELECT count(*) FROM data_scope),
  'site_profiles', (SELECT count(*) FROM site_profile)
)::text`
const result = readonlyQuery(query, { name: 'p0-seed-check', config })
const parsed = JSON.parse(result.result.trim()) as Record<string, unknown>
if (parsed.database !== config.expectedDb || Number(parsed.clients) !== 0 || Number(parsed.persons) !== 0) {
  throw new Error('p0 preflight found a wrong DB or pre-existing business data')
}
const path = `${process.env.TAJWAL_E2E_RUN_DIR}/data/p0-preflight.json`
writeFileSync(path, `${JSON.stringify({ ...parsed, checked_at: new Date().toISOString() }, null, 2)}\n`)
process.stdout.write(`${JSON.stringify(parsed)}\n`)

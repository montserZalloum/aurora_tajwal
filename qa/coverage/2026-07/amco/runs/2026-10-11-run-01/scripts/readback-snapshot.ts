import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_amco_202607_snap_world') throw new Error('Snapshot readback requires the AMCO world snapshot.')
const query = (sql: string, name: string) => readonlyQuery(sql, { name, config }).result.trim()
const database = query('SELECT current_database()', 'amco-snapshot-current-database')
const world = JSON.parse(query(`SELECT json_build_object(
  'clients', (SELECT count(*) FROM client WHERE code='AMCO'),
  'commercial_contracts', (SELECT count(*) FROM commercial_contract WHERE code='AMCO-2026-07'),
  'sites', (SELECT count(*) FROM site WHERE code='AMCO-HK-SITE'),
  'departments', (SELECT count(*) FROM department WHERE code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV','AMCO-D-HK-LC')),
  'job_titles', (SELECT count(*) FROM job_title WHERE code IN ('AMCO-J-EXP','AMCO-J-HK','AMCO-J-SV','AMCO-J-HK-LC')),
  'chains', (SELECT count(*) FROM approval_chain ac JOIN client c ON c.id=ac.scope_ref WHERE c.code='AMCO' AND ac.scope_kind='client' AND ac.valid_from=DATE '2026-07-01'),
  'people', (SELECT count(*) FROM onboarding_draft WHERE status='approved'),
  'employment_contracts', (SELECT count(*) FROM employment_contract ec JOIN person p ON p.id=ec.person_id JOIN onboarding_draft od ON od.person_id=p.id WHERE od.status='approved')
)`, 'amco-snapshot-world-counts')) as Record<string, number>
if (database !== config.expectedDb || world.clients !== 1 || world.commercial_contracts !== 1 || world.sites !== 1
  || world.departments !== 4 || world.job_titles !== 4 || world.chains !== 1 || world.people !== 51 || world.employment_contracts !== 0) {
  throw new Error(`AMCO snapshot readback did not match the stage-1 world: ${JSON.stringify({ database, world })}`)
}
const output = path.join(config.runDir, 'snapshots', `${config.expectedDb}.readback.json`)
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify({ database, world }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`AMCO SNAPSHOT READBACK PASS database=${database} people=${world.people} employment_contracts=${world.employment_contracts}\n`)

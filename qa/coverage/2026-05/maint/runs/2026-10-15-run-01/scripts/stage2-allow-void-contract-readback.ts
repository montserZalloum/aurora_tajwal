import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_maint05_202605'
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'ALLOW-VOID contract readback is restricted to the Maint 3640/4813 QA stack.')
}
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; personId: string }>
const n15 = registered.find((person) => person.alias === 'N15')
const n16 = registered.find((person) => person.alias === 'N16')
if (!n15 || !n16) throw new HarnessError('CONFIGURATION', 'ALLOW-VOID contract readback needs N15 and N16 mappings.')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const raw = readonlyQuery(`
  SELECT coalesce(json_agg(json_build_object('personId',p.id,'contractId',ec.id,
    'contractVersionCount',(SELECT count(*)::int FROM employment_contract x WHERE x.person_id=p.id),
    'allowances',coalesce((SELECT json_agg(json_build_object('id',ca.id,'scope',ca.scope,'amount',ca.amount::text,
      'validFrom',ca.valid_from::text,'validTo',ca.valid_to::text) ORDER BY ca.valid_from,ca.id)
      FROM contract_allowance ca WHERE ca.employment_contract_id=ec.id),'[]'::json)) ORDER BY p.master_job_number),'[]'::json)::text
  FROM employment_contract ec JOIN person p ON p.id=ec.person_id
  WHERE p.id IN (${quote(n15.personId)},${quote(n16.personId)}) AND ec.status='active'
`, { name: 'maint05-stage2-allow-void-contract-readback-final', config })
const rows = JSON.parse(raw.result.trim()) as Array<{ personId: string; contractId: string; contractVersionCount: number; allowances: Array<{ id: string; scope: string; amount: string; validFrom: string; validTo: string | null }> }>
const aliases = new Map([[n15.personId, 'N15'], [n16.personId, 'N16']])
const contracts = rows.map((row) => ({ alias: aliases.get(row.personId), ...row }))
const read15 = contracts.find((row) => row.alias === 'N15')
const read16 = contracts.find((row) => row.alias === 'N16')
if (contracts.length !== 2 || !read15 || !read16 || read15.contractVersionCount !== 1 || read16.contractVersionCount !== 1
  || !read15.allowances.some((allowance) => allowance.scope === 'personal' && Number(allowance.amount) === 100 && allowance.validFrom === '2026-05-01')
  || read16.allowances.some((allowance) => allowance.scope === 'personal')) {
  throw new HarnessError('DATABASE', `ALLOW-VOID N15/N16 contract readback does not match the authorized fix: ${raw.result}.`)
}
const result = { database, queryEvidence: raw.path, contracts }
const output = path.join(config.runDir, 'data/stage2-allow-void-contract-readback.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`ALLOW-VOID CONTRACT READBACK PASS ${JSON.stringify(contracts.map((row) => ({ alias: row.alias, contractVersionCount: row.contractVersionCount, personalAllowances: row.allowances.filter((allowance) => allowance.scope === 'personal') })))}\n`)

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_maint05_202605'
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'ALLOW-VOID is restricted to the guarded Maint 3640/4813 QA stack.')
}
const inputPath = path.join(config.runDir, 'data/stage2-personal-allowance-correction.json')
const input = JSON.parse(readFileSync(inputPath, 'utf8')) as {
  n15: { after: { contractId: string; personId: string } }
  n16: {
    personalAllowanceStillPresent: { id: string; scope: string; amount: string; validFrom: string; validTo: string | null }
    after: { contractId: string; personId: string }
  }
}
const row = input.n16.personalAllowanceStillPresent
if (row.scope !== 'personal' || Number(row.amount) !== 100 || row.validFrom !== '2026-05-01' || row.validTo !== null) {
  throw new HarnessError('DATABASE', `ALLOW-VOID expected exactly the known live N16 BB row; got ${JSON.stringify(row)}.`)
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const id = quote(row.id)
const contractId = quote(input.n16.after.contractId)
const raw = executePsql(config, `
BEGIN;
DO $$ BEGIN
  IF current_database() <> '${database}' THEN
    RAISE EXCEPTION 'ALLOW-VOID refused: current_database() is %', current_database();
  END IF;
END $$;
SELECT current_database();
SELECT coalesce(json_agg(json_build_object('id',ca.id,'contractId',ca.employment_contract_id,'scope',ca.scope,
  'amount',ca.amount::text,'validFrom',ca.valid_from::text,'validTo',ca.valid_to::text)),'[]'::json)::text
  FROM contract_allowance ca WHERE ca.id=${id};
DO $$ DECLARE exact_count integer; BEGIN
  SELECT count(*) INTO exact_count FROM contract_allowance ca
    WHERE ca.id=${id} AND ca.employment_contract_id=${contractId} AND ca.scope='personal'
      AND ca.amount=100 AND ca.valid_from=DATE '2026-05-01' AND ca.valid_to IS NULL;
  IF exact_count <> 1 THEN RAISE EXCEPTION 'ALLOW-VOID refused: exact N16 allowance row count is %', exact_count; END IF;
END $$;
DELETE FROM contract_allowance ca
  WHERE ca.id=${id} AND ca.employment_contract_id=${contractId} AND ca.scope='personal'
    AND ca.amount=100 AND ca.valid_from=DATE '2026-05-01' AND ca.valid_to IS NULL
  RETURNING json_build_object('deletedId',ca.id,'contractId',ca.employment_contract_id,'scope',ca.scope,
    'amount',ca.amount::text,'validFrom',ca.valid_from::text,'validTo',ca.valid_to::text)::text;
SELECT coalesce(json_agg(json_build_object('id',ca.id,'contractId',ca.employment_contract_id,'scope',ca.scope,
  'amount',ca.amount::text,'validFrom',ca.valid_from::text,'validTo',ca.valid_to::text)),'[]'::json)::text
  FROM contract_allowance ca WHERE ca.id=${id};
COMMIT;
`, { applicationName: 'maint05-allow-void-workaround' })
const lines = raw.split(/\r?\n/).filter(Boolean)
if (lines.length !== 4 || lines[0] !== database || JSON.parse(lines[3]!)?.length !== 0) {
  throw new HarnessError('DATABASE', `ALLOW-VOID SQL readback did not prove one exact deletion: ${raw}.`)
}
const before = JSON.parse(lines[1]!) as Array<Record<string, unknown>>
const deleted = JSON.parse(lines[2]!) as Record<string, unknown>
if (before.length !== 1 || before[0]?.id !== row.id || deleted.deletedId !== row.id) {
  throw new HarnessError('DATABASE', `ALLOW-VOID before/delete rows did not match the approved ID: ${raw}.`)
}
const contractsRaw = readonlyQuery(`
  SELECT coalesce(json_agg(json_build_object('alias',p.master_job_number,'personId',p.id,'contractId',ec.id,
    'contractVersionCount',(SELECT count(*)::int FROM employment_contract x WHERE x.person_id=p.id),
    'allowances',coalesce((SELECT json_agg(json_build_object('id',ca.id,'scope',ca.scope,'amount',ca.amount::text,
      'validFrom',ca.valid_from::text,'validTo',ca.valid_to::text) ORDER BY ca.valid_from,ca.id)
      FROM contract_allowance ca WHERE ca.employment_contract_id=ec.id),'[]'::json)) ORDER BY p.master_job_number),'[]'::json)::text
  FROM employment_contract ec JOIN person p ON p.id=ec.person_id
  WHERE ec.id IN (${quote(input.n15.after.contractId)},${contractId})
`, { name: 'maint05-stage2-allow-void-contracts-after', config }).result.trim()
const contracts = JSON.parse(contractsRaw) as Array<{ personId: string; contractId: string; contractVersionCount: number; allowances: Array<{ id: string; scope: string; amount: string; validFrom: string; validTo: string | null }> }>
const n15 = contracts.find((contract) => contract.contractId === input.n15.after.contractId)
const n16 = contracts.find((contract) => contract.contractId === input.n16.after.contractId)
if (contracts.length !== 2 || n15?.personId !== input.n15.after.personId || n16?.personId !== input.n16.after.personId
  || n15.contractVersionCount !== 1 || n16.contractVersionCount !== 1
  || !n15.allowances.some((allowance) => allowance.scope === 'personal' && Number(allowance.amount) === 100 && allowance.validFrom === '2026-05-01')
  || n16.allowances.some((allowance) => allowance.scope === 'personal')) {
  throw new HarnessError('DATABASE', `ALLOW-VOID contract readback differs from the approved correction: ${contractsRaw}.`)
}
const result = {
  database,
  currentDatabaseBeforeMutation: lines[0],
  label: 'WORKAROUND ALLOW-VOID',
  reason: 'E-3 offers dated amend/end only; no allowance-row void or in-place correction action exists.',
  before,
  deleted,
  afterById: JSON.parse(lines[3]!),
  contracts,
}
const output = path.join(config.runDir, 'data/stage2-allow-void-readback.json')
const sqlOutput = path.join(config.runDir, 'sql/stage2-allow-void-output.txt')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
mkdirSync(path.dirname(sqlOutput), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
writeFileSync(sqlOutput, `${raw}\n`, { mode: 0o600 })
process.stdout.write(`ALLOW-VOID PASS ${JSON.stringify({ database, deletedId: deleted.deletedId, N15Personal: n15.allowances.filter((allowance) => allowance.scope === 'personal').length, N16Personal: n16.allowances.filter((allowance) => allowance.scope === 'personal').length })}\n`)

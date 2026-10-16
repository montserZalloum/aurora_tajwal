import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig(); assertGuardedDatabase(config)
const result = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'jobNumber',max(p.master_job_number),'versions',COALESCE(json_agg(json_build_object('effectiveFrom',ec.effective_from,'effectiveTo',ec.effective_to,'rate',ec.pay_rate,'predecessorPresent',ec.supersedes_contract_id IS NOT NULL) ORDER BY ec.effective_from),'[]'::json))::text
  FROM employment_contract ec JOIN person p ON p.id=ec.person_id
  WHERE p.master_job_number='90000' AND ec.pay_rate_kind='monthly' AND ec.pay_rate=990.2000::numeric
`, { name: `delta2-g60-contract-chain-${config.expectedDb}`, config })
const body = JSON.parse(result.result.trim())
const safe = { database: config.expectedDb, alias: 'E04', versions: body.versions }
const outputPath = path.join(config.runDir, 'data', `delta2-g60-contract-chain-${config.expectedDb.endsWith('_amended') ? 'amended' : 'control'}.json`)
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(safe)}\n`)

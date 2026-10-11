import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { appPool, closePool } from '../../../../../../../api/src/platform/db/pool.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_amco_202607') throw new Error('API-pool identity check requires the AMCO working database.')
try {
  const result = await appPool().query<{ database: string }>('SELECT current_database() AS database')
  const database = result.rows[0]?.database
  if (database !== config.expectedDb) throw new Error(`API pool connected to ${database ?? 'no database'}, expected ${config.expectedDb}.`)
  const output = path.join(config.runDir, 'data', 'api-pool-database.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify({ database, check: 'SELECT current_database() through apiPool()', apiPort: config.apiPort }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`API POOL DATABASE PASS database=${database} api_port=${config.apiPort}\n`)
} finally {
  await closePool()
}

import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { appPool, closePool } from '../../../../../../../api/src/platform/db/pool.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_tadamon_202607' && config.expectedDb !== 'tajwal_qa_tadamon_202607_r2' && config.expectedDb !== 'tajwal_qa_tadamon_202607_snap_smoke_actions') throw new Error('API-pool identity check requires the guarded Tadamon working or disposable smoke database.')
try {
  const result = await appPool().query<{ database: string }>('SELECT current_database() AS database')
  const database = result.rows[0]?.database
  if (database !== config.expectedDb) throw new Error(`API pool connected to ${database ?? 'no database'}, expected ${config.expectedDb}.`)
  const output = path.join(config.runDir, 'data', `api-pool-database-${config.expectedDb}.json`)
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify({ database, check: 'SELECT current_database() through apiPool()', apiPort: config.apiPort }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`API POOL DATABASE PASS database=${database} api_port=${config.apiPort}\n`)
} finally {
  await closePool()
}

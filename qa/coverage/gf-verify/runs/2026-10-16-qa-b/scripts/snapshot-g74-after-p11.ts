import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { snapshotDb } from '../../../../../../tools/e2e/snapshot.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
const source = 'tajwal_qa_gfvb_g74closed'
const snapshot = 'tajwal_qa_gfvb_g74closed_after_p11'
if (config.expectedDb !== source || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new HarnessError('CONFIGURATION', 'The G-74 stage snapshot requires the guarded lane B G-74 database.')
}
const result = await snapshotDb(snapshot, config)
const report = { source, snapshot, stage: 'after-p11-reopen', createdAt: new Date().toISOString() }
const dataPath = path.join(config.runDir, 'data/g74-after-p11-snapshot.json')
mkdirSync(path.dirname(dataPath), { recursive: true, mode: 0o700 })
writeFileSync(dataPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ ...report, ...result })}\n`)

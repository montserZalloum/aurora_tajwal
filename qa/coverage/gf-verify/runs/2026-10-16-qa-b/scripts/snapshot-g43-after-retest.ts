import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { snapshotDb } from '../../../../../../tools/e2e/snapshot.js'

const config = loadConfig()
assertGuardedDatabase(config)
const source = 'tajwal_qa_gfvb_amco_g43'
const snapshot = 'tajwal_qa_gfvb_amco_g43_after_g43'
if (config.expectedDb !== source || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new Error('G-43 stage snapshot requires the guarded AMCO G-43 database on lane B ports.')
}
const result = await snapshotDb(snapshot, config)
const report = { source, snapshot, stage: 'after-g43-correction-and-close-prerequisite-attempt', createdAt: new Date().toISOString() }
const dataPath = path.join(config.runDir, 'data/g43-after-retest-snapshot.json')
mkdirSync(path.dirname(dataPath), { recursive: true, mode: 0o700 })
writeFileSync(dataPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ ...report, ...result })}\n`)

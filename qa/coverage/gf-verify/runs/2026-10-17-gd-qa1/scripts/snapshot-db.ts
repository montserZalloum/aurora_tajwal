import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig, snapshotDb } from '../../../../../../tools/e2e/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
const stage = process.argv[2]
if (!stage || !/^(g91|g92|g82|g82_frozen)$/.test(stage)) {
  throw new Error('Snapshot stage must be g91, g92, g82, or g82_frozen.')
}
const database = `${config.expectedDb}_after_${stage}`
const snapshot = await snapshotDb(database, config)
const manifestPath = path.join(config.runDir, 'snapshots', `${database}.json`)
writeFileSync(manifestPath, `${JSON.stringify({ ...snapshot, stage }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`SNAPSHOT PASS ${JSON.stringify({ ...snapshot, stage })}\n`)

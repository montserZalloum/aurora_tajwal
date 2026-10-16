import { snapshotDb } from '../../../../../../tools/e2e/snapshot.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const name = process.env.GFVC_SNAPSHOT_NAME
if (!name || !/^tajwal_qa_gfvc_[a-z0-9_]+$/.test(name)) {
  throw new HarnessError('CONFIGURATION', 'GFVC_SNAPSHOT_NAME must use the lane-owned tajwal_qa_gfvc_ prefix.')
}
const result = await snapshotDb(name, loadConfig())
process.stdout.write(`SNAPSHOT PASS database=${result.database} template=${result.template}\n`)

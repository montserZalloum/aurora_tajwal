import { snapshotDb } from '../../../../../../../tools/e2e/snapshot.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const name = process.argv[2] ?? ''
if (!/^tajwal_qa_gx_b3c_snap_(start|after_g03|after_n01|final)$/.test(name)) {
  throw new HarnessError('CONFIGURATION', 'Controls snapshot helper accepts only a named B3C controls-stage snapshot.')
}
process.stdout.write(JSON.stringify(await snapshotDb(name)) + '\n')

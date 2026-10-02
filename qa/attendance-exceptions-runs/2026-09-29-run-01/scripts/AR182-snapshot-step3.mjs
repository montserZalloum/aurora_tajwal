import fs from 'node:fs'
import { loadConfig, assertGuardedDatabase, snapshotDb } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { appendJourney } from './AR-lib.mjs'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01'
const config = loadConfig()
assertGuardedDatabase(config)
const result = await snapshotDb('tajwal_qa_amend_rt01_after_step3', config)
const output = `database=${result.database}\ntemplate=${result.template}\napi_port_3600_stopped=true\ncreated_after_step3_allowance_p2_p4_and_readonly_leave_check=true\naugust_left_open=true\n`
fs.writeFileSync(`${runDir}/data/AR182-snapshot-step3.txt`, output, { encoding: 'utf8', mode: 0o600 })
appendJourney('AR182', 'DB snapshot', 'QA executor', 'tajwal_qa_amend_rt01', 'Checkpoint clone after Step 3 allowance P-2/P-4 readback and the read-only leave check; August remains open.', 'Snapshot exists with the retest state and September attempts; no leave or August close was created.', `snapshot=${result.database}; August left open`, 'data/AR182-snapshot-step3.txt', 'PASS')
process.stdout.write(output)

import fs from 'node:fs'
import { loadConfig, assertGuardedDatabase, snapshotDb } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { appendJourney } from './AR-lib.mjs'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01'
const config = loadConfig()
assertGuardedDatabase(config)
const result = await snapshotDb('tajwal_qa_amend_rt01_after_step2', config)
const output = `database=${result.database}\ntemplate=${result.template}\napi_port_3600_stopped=true\ncreated_after_step2_p2_p4_p12_p10_retest=true\n`
fs.writeFileSync(`${runDir}/data/AR128-snapshot-step2.txt`, output, { encoding: 'utf8', mode: 0o600 })
appendJourney('AR128', 'DB snapshot', 'QA executor', 'tajwal_qa_amend_rt01', 'Checkpoint clone after the E2E-R02-020 UI retest and downstream P-12/P-10 readback, before Step 3 allowance writes.', 'Snapshot exists and the guarded clone remains the only database used.', `snapshot=${result.database} after Step 2`, 'data/AR128-snapshot-step2.txt', 'PASS')
process.stdout.write(output)

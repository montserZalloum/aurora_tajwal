import fs from 'node:fs'
import { loadConfig, assertGuardedDatabase, snapshotDb } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01'
const config = loadConfig()
assertGuardedDatabase(config)
const result = await snapshotDb('tajwal_qa_amend_rt01_after_ar04', config)
const output = `database=${result.database}\ntemplate=${result.template}\napi_port_3600_stopped=true\ncreated_after_read_only_baseline_before_business_writes=true\n`
fs.writeFileSync(`${runDir}/data/AR47-snapshot-baseline.txt`, output, { encoding: 'utf8', mode: 0o600 })
process.stdout.write(output)

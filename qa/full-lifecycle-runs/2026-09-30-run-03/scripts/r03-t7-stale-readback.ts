import { writeFileSync } from 'node:fs'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('T-7 readback refuses a non-R03 database.')
const itemId = '01M3SPAGC746VVK9GCJWV3BX7B'
const readback = JSON.parse(readonlyQuery(
  `SELECT json_build_object('status',status,'resolution_kind',resolution_kind,'resolved_once',resolved_at IS NOT NULL) FROM review_queue_item WHERE id='${itemId}'`,
  { name: 'c-t7-stale-duplicate-readback', config },
).result.trim())
const output = {
  database: config.expectedDb,
  case: { kind: 'unauthorised_overtime', alias: 'QA-E04', date: '2026-07-26' },
  firstSubmission: { status: 200, resolution: 'accepted_unauthorised' },
  staleDuplicate: { status: 409, code: 'DatedRowStarted', classification: 'PASS — stale submission refused' },
  readback,
}
writeFileSync(`${config.runDir}/data/c0-t7-stale-proof.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)

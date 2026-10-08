import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-10-03-run-04'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('T-6 post-read requires the guarded R04b database.')

const action = JSON.parse(await readFile(path.join(runDir, 'data/action-smoke-t6-conflict-resolution.json'), 'utf8')) as {
  database: string
  result?: { json?: { queue_item_id?: string; segment?: { punch_pair_id?: string }; record?: { id?: string } } }
}
const queueId = action.result?.json?.queue_item_id
const pairId = action.result?.json?.segment?.punch_pair_id
const recordId = action.result?.json?.record?.id
if (action.database !== config.expectedDb || !queueId || !pairId || !recordId) throw new Error('T-6 action smoke lacks the R04b conflict identities.')
const raw = readonlyQuery(
  `SELECT json_build_object(
     'database',current_database(),
     'queueId',(SELECT q.id FROM review_queue_item q WHERE q.id='${queueId}'),
     'kind',(SELECT q.kind FROM review_queue_item q WHERE q.id='${queueId}'),
     'queueStatus',(SELECT q.status FROM review_queue_item q WHERE q.id='${queueId}'),
     'resolution',(SELECT q.resolution_kind FROM review_queue_item q WHERE q.id='${queueId}'),
     'pairId',(SELECT pp.id FROM punch_pair pp WHERE pp.id='${pairId}'),
     'origin',(SELECT pp.origin FROM punch_pair pp WHERE pp.id='${pairId}'),
     'supersededBy',(SELECT pp.superseded_by_pair_id FROM punch_pair pp WHERE pp.id='${pairId}'),
     'heldBy',(SELECT pp.held_by_item_id FROM punch_pair pp WHERE pp.id='${pairId}'),
     'recordId',(SELECT ar.id FROM attendance_record ar WHERE ar.id='${recordId}'),
     'recordSource',(SELECT ar.source_flag FROM attendance_record ar WHERE ar.id='${recordId}'),
     'deviceSeconds',(SELECT ar.device_seconds FROM attendance_record ar WHERE ar.id='${recordId}'),
     'payableSeconds',(SELECT ar.payable_seconds FROM attendance_record ar WHERE ar.id='${recordId}')
   )::text`,
  { name: 'r04-t6-conflict-corrected-postread', config },
).result.trim()
if (!raw) throw new Error('T-6 post-read returned no row.')
const evidence = JSON.parse(raw) as Record<string, unknown>
if (evidence.database !== config.expectedDb || evidence.kind !== 'segment_conflict'
  || evidence.queueStatus !== 'resolved' || evidence.resolution !== 'adopt_device'
  || evidence.origin !== 'device' || evidence.supersededBy !== null || evidence.heldBy !== null
  || evidence.deviceSeconds !== 40_440 || evidence.payableSeconds !== 40_500) {
  throw new Error(`T-6 corrected post-read did not match the saved action response: ${raw}`)
}
await writeFile(path.join(runDir, 'data/t6-conflict-postread.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(evidence)}\n`)

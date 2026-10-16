import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

type World = { persons: Array<{ id: string; alias: string; jobNumber: string }> }
type QueueRow = {
  id: string; kind: string; period: string; status: string; personId: string | null; jobNumber: string | null;
  contractId: string | null; entryDate: string | null; evidence: Record<string, unknown>
}
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_code') throw new HarnessError('CONFIGURATION', 'Queue details need the guarded gfvc CEMO database.')
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as World
const aliasByPersonId = new Map(world.persons.map(person => [person.id, person.alias]))
const aliasByJobNumber = new Map(world.persons.map(person => [person.jobNumber, person.alias]))
const raw = readonlyQuery(`SELECT COALESCE(json_agg(json_build_object(
  'id',qi.id,'kind',qi.kind,'period',qi.period,'status',qi.status,'personId',qi.person_id,
  'jobNumber',p.master_job_number,'contractId',qi.subject_ref->>'employment_contract_id',
  'entryDate',COALESCE(qi.subject_ref->>'entry_date',qi.subject_ref->>'date'),'evidence',qi.evidence
) ORDER BY qi.kind,qi.id),'[]'::json)::text
FROM review_queue_item qi LEFT JOIN person p ON p.id=qi.person_id
WHERE qi.period='2026-07'`, { name: 'gf-integrated-july-queue-details', config })
const source = JSON.parse(raw.result.trim()) as QueueRow[]
const items = source.map(row => ({
  ...row,
  alias: row.personId ? aliasByPersonId.get(row.personId) ?? null : row.jobNumber ? aliasByJobNumber.get(row.jobNumber) ?? null : null,
}))
const result = {
  database: config.expectedDb, period: '2026-07', itemCount: items.length,
  countsByKindStatus: Object.fromEntries([...new Set(items.map(item => item.kind))].map(kind => [kind,
    Object.fromEntries([...new Set(items.filter(item => item.kind === kind).map(item => item.status))]
      .map(status => [status, items.filter(item => item.kind === kind && item.status === status).length])),
  ])),
  items,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/gf-integrated-queue-details.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS integrated queue details ${JSON.stringify({ database: result.database, itemCount: result.itemCount, countsByKindStatus: result.countsByKindStatus })}\n`)

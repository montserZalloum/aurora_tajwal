import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new Error('CEMO C07 attribution gate requires the guarded database and 3590/4763 stack.')
}
const runDir = config.runDir
const twoPerson = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-import-2p.json'), 'utf8')) as {
  database: string; batchReadback: { id: string }; c07AttributionGate: { status: string; expectedSegments: number }
}
const smoke = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-action-smoke-t7-attribution-assignment.json'), 'utf8')) as {
  database: string; fixture: { id: string; entryDate: string; personId: string }; contractLabel: string
  readback: { item: { status: string; resolutionKind: string; contractId: string }; pairs: Array<Record<string, unknown>> }
}
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as { moneyInputsPerContract: Array<{
  alias: string; contractKey: string; contractId: string; salaryRow: number; rateJodPerHour: string
}> }
const c07P = world.moneyInputsPerContract.find((row) => row.alias === 'C07' && row.contractKey === 'C07-R35')
const c07S = world.moneyInputsPerContract.find((row) => row.alias === 'C07' && row.contractKey === 'C07-R36')
if (twoPerson.database !== config.expectedDb || !c07P || !c07S || smoke.database !== config.expectedDb
  || smoke.readback.item.status !== 'resolved' || smoke.readback.item.resolutionKind !== 'assigned_contract'
  || smoke.readback.item.contractId !== c07P.contractId || smoke.readback.pairs.length !== 2) {
  throw new Error(`C07 attribution route-probe preflight mismatch: ${JSON.stringify({ twoPerson, smoke })}`)
}
const batchId = twoPerson.batchReadback.id.replaceAll("'", "''")
const pId = c07P.contractId.replaceAll("'", "''")
const sId = c07S.contractId.replaceAll("'", "''")
const personId = smoke.fixture.personId.replaceAll("'", "''")
const readbackRaw = readonlyQuery(`
  WITH c07 AS (SELECT id FROM person WHERE id='${personId}')
  SELECT json_build_object(
    'database', current_database(),
    'segments', COALESCE((
      SELECT json_agg(json_build_object(
        'pairId',pp.id,'entryDate',pp.entry_date::text,
        'inAt',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
        'outAt',to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
        'durationSeconds',pp.duration_seconds,'contractId',pp.employment_contract_id,
        'pairingMethod',pp.pairing_method,'heldByItemId',pp.held_by_item_id,
        'workCode',(SELECT pe.work_code FROM punch_event pe WHERE pe.id=pp.in_event_id AND pe.punched_at=pp.in_event_punched_at),
        'attendance', (SELECT json_build_object('id',ar.id,'contractId',ar.employment_contract_id,
          'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,'outOfRoster',ar.out_of_roster)
          FROM attendance_record ar WHERE ar.person_id=pp.person_id AND ar.employment_contract_id=pp.employment_contract_id
            AND ar.entry_date=pp.entry_date AND ar.voided_by_reattribution=false LIMIT 1)
      ) ORDER BY pp.entry_date,pp.in_at)
      FROM punch_pair pp JOIN c07 ON pp.person_id=c07.id WHERE pp.import_batch_id='${batchId}'
    ), '[]'::json),
    'c07Queues', COALESCE((
      SELECT json_agg(json_build_object('id',rq.id,'kind',rq.kind,'status',rq.status,
        'date',rq.subject_ref->>'entry_date','resolutionKind',rq.resolution_kind,
        'contractId',rq.resolution_ref->>'employment_contract_id',
        'candidateIds',rq.evidence->'candidate_contract_ids') ORDER BY rq.subject_ref->>'entry_date')
      FROM review_queue_item rq JOIN c07 ON rq.person_id=c07.id AND rq.period='2026-07'
      WHERE rq.kind='attribution_ambiguous'
    ), '[]'::json)
  )::text
`, { name: 'stage2-cemo-c07-attribution-gate-readback', config }).result.trim()
const readback = JSON.parse(readbackRaw) as {
  database: string
  segments: Array<{ pairId: string; entryDate: string; inAt: string; outAt: string; durationSeconds: number; contractId: string | null; heldByItemId: string | null; attendance: Record<string, unknown> | null }>
  c07Queues: Array<{ id: string; kind: string; status: string; date: string; resolutionKind: string | null; contractId: string | null; candidateIds: string[] }>
}
if (readback.database !== config.expectedDb || readback.segments.length !== 62) {
  throw new Error(`C07 readback expected 62 2-person file segments: ${JSON.stringify({ database: readback.database, segments: readback.segments.length })}`)
}
const annotated = readback.segments.map((segment) => ({
  ...segment,
  contractKey: segment.contractId === c07P.contractId ? 'C07:P' : segment.contractId === c07S.contractId ? 'C07:S' : null,
  hourlyRate: segment.contractId === c07P.contractId ? c07P.rateJodPerHour : segment.contractId === c07S.contractId ? c07S.rateJodPerHour : null,
  expectedByClock: segment.inAt.slice(11, 16) === '08:00' ? 'C07:P' : segment.inAt.slice(11, 16) === '16:00' ? 'C07:S' : null,
}))
const wrong = annotated.filter((segment) => segment.contractKey !== null && segment.contractKey !== segment.expectedByClock)
const openAttribution = readback.c07Queues.filter((item) => item.status !== 'resolved')
const routeProbe = annotated.filter((segment) => segment.entryDate === smoke.fixture.entryDate)
const output = {
  database: config.expectedDb,
  sourceFile: 'CEMENTRA-OTHER-2026-07-SYNTHETIC-2p.xlsx',
  c07Contracts: { primary: { id: c07P.contractId, rateJodPerHour: c07P.rateJodPerHour }, second: { id: c07S.contractId, rateJodPerHour: c07S.rateJodPerHour } },
  routeAttempt: {
    queueItemId: smoke.fixture.id, date: smoke.fixture.entryDate, route: 'T-7 contract-candidate selector → إسناد وإنشاء الحضور',
    selectedContract: { key: 'C07:P', id: c07P.contractId, rateJodPerHour: c07P.rateJodPerHour },
    result: 'The selected person-day route assigned both same-day pairs to one contract; it cannot split the morning and evening segment across P and S.',
    pairReadback: routeProbe,
  },
  summary: {
    totalSegments: annotated.length,
    correctContractSegments: annotated.filter((segment) => segment.contractKey === segment.expectedByClock).length,
    misattributedSegments: wrong.length,
    unattributedSegments: annotated.filter((segment) => segment.contractId === null).length,
    openAttributionQueueItems: openAttribution.length,
  },
  segments: annotated,
  attributionQueueReadback: readback.c07Queues,
  classification: 'product',
  cause: 'attribution_ambiguous is keyed to person-day; the named candidate assignment applies one contract to every current unattributed pair on that date. C07 has both P and S Friday pairs, so the path puts the evening S pair on P. Four other Friday dates remain open for the same reason.',
}
const outputPath = path.join(runDir, 'data/stage2-c07-attribution-gate.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, summary: output.summary, routeProbe: { date: smoke.fixture.entryDate, pairs: routeProbe.map(({ inAt, outAt, contractKey, hourlyRate }) => ({ inAt, outAt, contractKey, hourlyRate })) }, openQueueDates: openAttribution.map((item) => item.date) })}\n`)

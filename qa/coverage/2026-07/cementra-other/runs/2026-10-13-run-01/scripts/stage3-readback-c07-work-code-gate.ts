import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type JsonRecord = Record<string, any>
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', 'Stage-3 C07 work-code readback requires the guarded working DB and 3590/4763 stack.')
}
const runDir = config.runDir
const imported = JSON.parse(readFileSync(path.join(runDir, 'data/stage3-import-2p.json'), 'utf8')) as {
  database: string; batchReadback: { id: string; rowCount: number }; c07AttributionGate: { status: string }
}
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world-wc.json'), 'utf8')) as {
  moneyInputsPerContract: Array<{ alias: string; contractKey: string; contractId: string; sourceContractId: string; rateJodPerHour: string }>
}
const p = world.moneyInputsPerContract.find((row) => row.alias === 'C07' && row.contractKey === 'C07-R35')
const s = world.moneyInputsPerContract.find((row) => row.alias === 'C07' && row.contractKey === 'C07-R36')
if (imported.database !== config.expectedDb || imported.batchReadback.rowCount !== 158
  || !p || !s
  || p.rateJodPerHour !== '2.2500' || s.rateJodPerHour !== '1.2500') {
  throw new HarnessError('CONFIGURATION', `Stage-3 C07 two-person import gate differs from the approved world: ${JSON.stringify({ imported, p, s })}.`)
}
const batchId = imported.batchReadback.id.replaceAll("'", "''")
const raw = readonlyQuery(`
  WITH segments AS (
    SELECT pp.id AS pair_id, pp.person_id, pp.entry_date, pp.in_at, pp.out_at, pp.duration_seconds,
           pp.employment_contract_id, pp.held_by_item_id, pp.legal_entity_id,
           pe.work_code, ec.device_work_code AS contract_work_code, ec.effective_from, ec.effective_to,
           (SELECT count(*) FROM employment_contract match
             WHERE match.person_id=pp.person_id AND match.legal_entity_id=pp.legal_entity_id
               AND match.device_work_code=pe.work_code AND match.effective_from<=pp.entry_date
               AND (match.effective_to IS NULL OR pp.entry_date<match.effective_to)) AS matching_work_code_contracts,
           (SELECT json_build_object('id',ar.id,'contractId',ar.employment_contract_id,
             'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,'outOfRoster',ar.out_of_roster)
              FROM attendance_record ar WHERE ar.person_id=pp.person_id AND ar.employment_contract_id=pp.employment_contract_id
                AND ar.entry_date=pp.entry_date AND ar.voided_by_reattribution=false LIMIT 1) AS attendance
      FROM punch_pair pp
      JOIN import_batch ib ON ib.id=pp.import_batch_id
      JOIN person person ON person.id=pp.person_id
      JOIN punch_event pe ON pe.id=pp.in_event_id AND pe.punched_at=pp.in_event_punched_at
      LEFT JOIN employment_contract ec ON ec.id=pp.employment_contract_id
     WHERE ib.id='${batchId}' AND person.master_job_number='90006'
  )
  SELECT json_build_object('database',current_database(),
    'segments',COALESCE((SELECT json_agg(json_build_object('pairId',pair_id,'entryDate',entry_date::text,
      'inAt',to_char(in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
      'outAt',to_char(out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
      'durationSeconds',duration_seconds,'contractId',employment_contract_id,'heldByItemId',held_by_item_id,
      'workCode',work_code,'contractWorkCode',contract_work_code,'effectiveFrom',effective_from::text,
      'effectiveTo',effective_to::text,'matchingWorkCodeContracts',matching_work_code_contracts,
      'attributionStep',CASE WHEN matching_work_code_contracts=1 AND contract_work_code=work_code
          AND employment_contract_id IS NOT NULL THEN 'step_1_work_code' ELSE 'not_step_1' END,
      'attendance',attendance) ORDER BY entry_date,in_at) FROM segments),'[]'::json),
    'openAttribution',COALESCE((SELECT json_agg(json_build_object('id',qi.id,'status',qi.status,
      'entryDate',qi.subject_ref->>'entry_date','kind',qi.kind) ORDER BY qi.id)
      FROM review_queue_item qi JOIN person person ON person.id=qi.person_id
      WHERE person.master_job_number='90006' AND qi.period='2026-07' AND qi.kind='attribution_ambiguous'),'[]'::json)
  )::text
`, { name: 'stage3-cemo-c07-work-code-attribution-readback', config }).result.trim()
const readback = JSON.parse(raw) as { database: string; segments: Array<JsonRecord>; openAttribution: Array<JsonRecord> }
if (readback.database !== config.expectedDb || readback.segments.length !== 62) {
  throw new HarnessError('DATABASE', `Stage-3 C07 two-person readback expected 62 segments: ${JSON.stringify({ database: readback.database, count: readback.segments.length })}.`)
}
const byContractId = new Map([
  [p.contractId, { key: 'C07:P', rate: p.rateJodPerHour }], [p.sourceContractId, { key: 'C07:P', rate: p.rateJodPerHour }],
  [s.contractId, { key: 'C07:S', rate: s.rateJodPerHour }], [s.sourceContractId, { key: 'C07:S', rate: s.rateJodPerHour }],
])
const segments = readback.segments.map((row) => ({
  ...row,
  entryDate: row.entryDate,
  contractKey: byContractId.get(row.contractId)?.key ?? null,
  rateJodPerHour: byContractId.get(row.contractId)?.rate ?? null,
  expectedContractByClock: row.inAt.slice(11, 16) === '08:00' ? 'C07:P' : row.inAt.slice(11, 16) === '16:00' ? 'C07:S' : null,
}))
const misattributed = segments.filter((row) => row.contractKey !== row.expectedContractByClock)
const missingAttendance = segments.filter((row) => !row.attendance || row.heldByItemId !== null)
const fridayDates = new Set(['2026-07-03','2026-07-10'])
const fridaySegments = segments.filter((row) => fridayDates.has(row.entryDate))
const fridayByDate = Object.fromEntries([...fridayDates].map((date) => [date, fridaySegments.filter((row) => row.entryDate === date)
  .map((row) => ({ entryDate: row.entryDate, inAt: row.inAt, outAt: row.outAt,
    contractKey: row.contractKey, rateJodPerHour: row.rateJodPerHour,
    workCode: row.workCode, contractWorkCode: row.contractWorkCode,
    matchingWorkCodeContracts: row.matchingWorkCodeContracts, attributionStep: row.attributionStep,
    attendance: row.attendance }))]))
const fridayStep1Count = fridaySegments.filter((row) => row.attributionStep === 'step_1_work_code'
  && row.contractKey === row.expectedContractByClock).length
const gate = {
  database: config.expectedDb,
  classification: 'work_code_step1',
  sourceFile: 'CEMENTRA-OTHER-2026-07-SYNTHETIC-2p.xlsx',
  c07Contracts: { primary: { contractId: p.contractId, rateJodPerHour: p.rateJodPerHour, workCode: 'CEMO-P' },
    second: { contractId: s.contractId, rateJodPerHour: s.rateJodPerHour, workCode: 'CEMO-S' } },
  summary: { totalSegments: segments.length, misattributedSegments: misattributed.length,
    unattributedSegments: segments.filter((row) => row.contractId === null).length,
    heldSegments: segments.filter((row) => row.heldByItemId !== null).length,
    july3And10Segments: fridaySegments.length, fridayStep1Matches: fridayStep1Count,
    openAttributionItems: readback.openAttribution.length },
  fridayAttributionReadback: fridayByDate,
  fullReadback: segments,
  queueReadback: readback.openAttribution,
  cause: 'The unique active contract device_work_code matched each punch work_code at FR-EMP-15 attribution step 1; the readback records entry_date, contract code, contract ID, and attendance row for every segment.',
}
if (gate.summary.misattributedSegments !== 0 || gate.summary.unattributedSegments !== 0 || gate.summary.heldSegments !== 0
  || gate.summary.july3And10Segments !== 4 || gate.summary.fridayStep1Matches !== 4 || gate.summary.openAttributionItems !== 0
  || missingAttendance.length > 0 || misattributed.length > 0) {
  throw new HarnessError('DATABASE', `C07 step-1 work-code gate did not resolve every segment correctly: ${JSON.stringify({ summary: gate.summary, fridayByDate, missingAttendance, misattributed })}.`)
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage3-c07-attribution-gate.json'), `${JSON.stringify(gate, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: gate.database, summary: gate.summary, fridayAttributionReadback: fridayByDate })}\n`)

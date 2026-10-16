import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t5 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'

type Manifest = { outputs: Record<string, { event_count: number; self_test: { passed: boolean } }>; alias_to_synthetic_badge: Record<string, string> }
type Person = { id: string; alias: string; name: string; jobNumber: string }
type Contract = { id: string; alias: string; contractKey: string; salaryRow: number; contractRole: string; payRate: string; deviceWorkCode: string }
type World = { scope: { site: { id: string; name: string }; department: { id: string; name: string } }; persons: Person[]; contracts: Contract[]; deviceAndBadges: { device: { serial: string } } }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvb_cemo05' || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new HarnessError('CONFIGURATION', 'G-62 two-person T-5 import requires the guarded lane B CEMO05 clone.')
}
const runDir = config.runDir
const sourceRunDir = path.resolve(runDir, '../../../2026-05/cementra-other/runs/2026-10-14-run-01')
const punchesDir = path.resolve(sourceRunDir, '../../punches')
const fileName = 'CEMENTRA-OTHER-2026-05-SYNTHETIC-2p.xlsx'
const fullFileName = 'CEMENTRA-OTHER-2026-05-SYNTHETIC.xlsx'
const filePath = path.join(punchesDir, fileName)
const world = JSON.parse(readFileSync(path.join(sourceRunDir, 'system/world.json'), 'utf8')) as World
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as Manifest
const expectedEvents = manifest.outputs[fileName]?.event_count
const cohort = ['O02', 'O04']
const contracts = world.contracts.filter(row => cohort.includes(row.alias))
if (expectedEvents !== 208 || manifest.outputs[fileName]?.self_test.passed !== true
  || Object.keys(manifest.alias_to_synthetic_badge).length !== 10 || contracts.length !== 4) {
  throw new HarnessError('CONFIGURATION', 'REF two-person fixture must attest 208 events, 10 badges, and the four O02/O04 contracts.')
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const serial = world.deviceAndBadges.device.serial
const siteName = world.scope.site.name
const preflight = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),
    'site',(SELECT s.name_ar FROM device d JOIN site s ON s.id=d.site_id WHERE d.serial=${q(serial)} AND d.retired_at IS NULL),
    'activeDeviceCount',(SELECT count(*)::int FROM device WHERE serial=${q(serial)} AND retired_at IS NULL),
    'priorBatches',(SELECT count(*)::int FROM import_batch WHERE source_file_name IN (${q(fileName)},${q(fullFileName)})
      AND device_id=(SELECT id FROM device WHERE serial=${q(serial)} AND retired_at IS NULL LIMIT 1)),
    'deviceEvents',(SELECT count(*)::int FROM punch_event WHERE device_serial=${q(serial)}),
    'activePairs',(SELECT count(*)::int FROM punch_pair pp JOIN import_batch ib ON ib.id=pp.import_batch_id
      WHERE ib.device_id=(SELECT id FROM device WHERE serial=${q(serial)} AND retired_at IS NULL LIMIT 1) AND pp.superseded_by_pair_id IS NULL)
  )::text
`, { name: 'stage2-cemo05-t5-two-person-preflight', config }).result.trim()) as Record<string, unknown>
if (preflight.database !== config.expectedDb || preflight.site !== siteName || preflight.activeDeviceCount !== 1
  || preflight.priorBatches !== 0 || preflight.deviceEvents !== 0 || preflight.activePairs !== 0) {
  throw new HarnessError('CONFIGURATION', `G-62 import refused: CEMO05 clone is not at the accepted _snap_world boundary: ${JSON.stringify(preflight)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let preview: Awaited<ReturnType<typeof t5.uploadPreview>> | null = null
let confirmation: Awaited<ReturnType<typeof t5.confirmImport>> | null = null
let cleaning: Awaited<ReturnType<typeof t5.readCleaningReport>> | null = null
try {
  const page = await loginAs(context, 'U-140', config)
  preview = await t5.uploadPreview(page, { filePath, deviceSerial: serial, templateName: 'BioTime export' }, {
    config, evidence: 'shot', evidenceKey: 'g62-t5-two-person-preview',
  })
  if (preview.httpStatus < 200 || preview.httpStatus >= 300 || preview.summary.rows !== expectedEvents
    || preview.summary.valid !== expectedEvents || preview.summary.invalid !== 0 || !preview.summary.canConfirm || preview.summary.errors.length) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', `T-5 two-person preview differs from the REF fixture: ${JSON.stringify(preview)}`)
  }
  confirmation = await t5.confirmImport(page, { config, evidence: 'full', evidenceKey: 'g62-t5-two-person-imported' })
  if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
    throw new ProductError('API_NON_2XX', `T-5 two-person import returned HTTP ${confirmation.httpStatus}.`, { status: confirmation.httpStatus })
  }
  cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: confirmation.batchId }, { config })
} finally {
  await closeContext(context)
  await browser.close()
}

const batchId = confirmation!.batchId!
const personIds = world.persons.filter(person => cohort.includes(person.alias)).map(person => q(person.id)).join(',')
const raw = readonlyQuery(`
  WITH batch AS (
    SELECT ib.id,ib.status,ib.row_count,ib.inserted_count,ib.quarantined_count,ib.source_file_name,d.serial,s.name_ar AS site_name
      FROM import_batch ib JOIN device d ON d.id=ib.device_id JOIN site s ON s.id=d.site_id WHERE ib.id=${q(batchId)}
  ), segments AS (
    SELECT pp.id AS pair_id,p.master_job_number AS job_number,p.id AS person_id,pp.entry_date,pp.in_at,pp.out_at,
      pp.duration_seconds,pp.crosses_midnight,pp.employment_contract_id,pp.held_by_item_id,
      pin.work_code,ec.device_work_code AS contract_work_code,
      (SELECT count(*)::int FROM employment_contract match WHERE match.person_id=pp.person_id
        AND match.legal_entity_id=pp.legal_entity_id AND match.device_work_code=pin.work_code
        AND match.effective_from<=pp.entry_date AND (match.effective_to IS NULL OR pp.entry_date<match.effective_to)) AS matching_work_code_contracts,
      (SELECT json_build_object('id',ar.id,'contractId',ar.employment_contract_id,'entryDate',ar.entry_date::text,
        'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,'outOfRoster',ar.out_of_roster)
        FROM attendance_record ar WHERE ar.person_id=pp.person_id AND ar.employment_contract_id=pp.employment_contract_id
          AND ar.entry_date=pp.entry_date AND NOT ar.voided_by_reattribution LIMIT 1) AS attendance
    FROM punch_pair pp JOIN import_batch ib ON ib.id=pp.import_batch_id JOIN person p ON p.id=pp.person_id
      JOIN punch_event pin ON pin.id=pp.in_event_id AND pin.punched_at=pp.in_event_punched_at
      LEFT JOIN employment_contract ec ON ec.id=pp.employment_contract_id
    WHERE ib.id=${q(batchId)} AND pp.person_id IN (${personIds})
  )
  SELECT json_build_object(
    'database',current_database(),
    'batch',(SELECT json_build_object('id',id,'status',status,'rowCount',row_count,'insertedCount',inserted_count,
      'quarantinedCount',quarantined_count,'sourceFileName',source_file_name,'deviceSerial',serial,'siteName',site_name) FROM batch),
    'eventCounts',(SELECT json_build_object('events',count(*)::int,'resolved',count(*) FILTER(WHERE resolution_status='resolved')::int,
      'quarantined',count(*) FILTER(WHERE resolution_status='quarantined')::int) FROM punch_event WHERE import_batch_id=${q(batchId)}),
    'pairCounts',(SELECT json_build_object('pairs',count(*)::int,'attributed',count(*) FILTER(WHERE employment_contract_id IS NOT NULL AND held_by_item_id IS NULL)::int,
      'held',count(*) FILTER(WHERE held_by_item_id IS NOT NULL)::int) FROM punch_pair WHERE import_batch_id=${q(batchId)}),
    'segments',COALESCE((SELECT json_agg(json_build_object('pairId',pair_id,'jobNumber',job_number,'personId',person_id,
      'entryDate',entry_date::text,'inAt',to_char(in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
      'outAt',to_char(out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),'durationSeconds',duration_seconds,
      'crossesMidnight',crosses_midnight,'contractId',employment_contract_id,'heldByItemId',held_by_item_id,
      'workCode',work_code,'contractWorkCode',contract_work_code,'matchingWorkCodeContracts',matching_work_code_contracts,
      'attributionStep',CASE WHEN matching_work_code_contracts=1 AND contract_work_code=work_code AND employment_contract_id IS NOT NULL
        THEN 'step_1_work_code' ELSE 'not_step_1' END,'attendance',attendance) ORDER BY job_number,entry_date,in_at) FROM segments),'[]'::json),
    'gateQueueItems',COALESCE((SELECT json_agg(json_build_object('id',qi.id,'kind',qi.kind,'status',qi.status,'period',qi.period,
      'subjectRef',qi.subject_ref,'evidence',qi.evidence,'candidates',qi.candidates) ORDER BY qi.kind,qi.id)
      FROM review_queue_item qi WHERE qi.person_id IN (${personIds}) AND qi.status='open'
        AND qi.kind IN ('segment_conflict','cross_contract_overlap','attribution_ambiguous')),'[]'::json)
  )::text
`, { name: 'stage2-cemo05-t5-two-person-segment-readback', config })
const readback = JSON.parse(raw.result.trim()) as {
  database: string; batch: Record<string, any>; eventCounts: { events: number; resolved: number; quarantined: number }
  pairCounts: { pairs: number; attributed: number; held: number }; segments: Array<Record<string, any>>; gateQueueItems: Array<Record<string, any>>
}
const personById = new Map(world.persons.map(person => [person.id, person]))
const contractById = new Map(world.contracts.map(contract => [contract.id, contract]))
const segments = readback.segments.map(segment => {
  const person = personById.get(segment.personId)
  const contract = contractById.get(segment.contractId)
  return { ...segment, alias: person?.alias ?? null, contractKey: contract?.contractKey ?? null,
    contractRole: contract?.contractRole ?? null, hourlyRate: contract?.payRate ?? null,
    expectedCode: contract?.contractRole === 'primary' ? 'CEMO-P' : contract?.contractRole === 'second' ? 'CEMO-S' : null,
    expectedRoleByClock: segment.inAt.slice(11, 16) === '08:00' ? 'primary' : segment.inAt.slice(11, 16) === '16:00' ? 'second' : null }
})
const wrong = segments.filter(segment => segment.expectedCode !== segment.workCode || segment.contractWorkCode !== segment.workCode
  || segment.matchingWorkCodeContracts !== 1 || segment.contractRole !== segment.expectedRoleByClock
  || segment.attributionStep !== 'step_1_work_code' || segment.heldByItemId !== null || !segment.attendance)
const boundaryS = segments.find(segment => segment.alias === 'O02' && segment.entryDate === '2026-05-30' && segment.inAt.slice(11, 16) === '16:00')
const boundaryP = segments.find(segment => segment.alias === 'O02' && segment.entryDate === '2026-05-31' && segment.inAt.slice(11, 16) === '08:00')
const o04Friday = segments.filter(segment => segment.alias === 'O04' && segment.entryDate === '2026-05-08')
const o04FridayOk = o04Friday.length === 2 && o04Friday.every(segment => segment.durationSeconds === 28800
  && segment.attributionStep === 'step_1_work_code' && segment.heldByItemId === null && segment.attendance)
const o04Boundaries = Array.from({ length: 31 }, (_, index) => `2026-05-${String(index + 1).padStart(2, '0')}`).map(date => {
  const p = segments.find(segment => segment.alias === 'O04' && segment.entryDate === date && segment.contractRole === 'primary')
  const s = segments.find(segment => segment.alias === 'O04' && segment.entryDate === date && segment.contractRole === 'second')
  return { date, pOutAt: p?.outAt ?? null, sInAt: s?.inAt ?? null, touching: Boolean(p && s && p.outAt === s.inAt) }
})
const boundaryOk = boundaryS?.outAt === '2026-05-31 08:00:00' && boundaryS?.durationSeconds === 57600
  && boundaryS?.contractRole === 'second' && boundaryP?.inAt === '2026-05-31 08:00:00' && boundaryP?.contractRole === 'primary'
  && o04Boundaries.every(row => row.touching)
const gate = {
  status: readback.database === config.expectedDb && readback.batch?.rowCount === 208 && readback.eventCounts.events === 208
    && readback.pairCounts.pairs === 104 && segments.length === 104 && wrong.length === 0 && boundaryOk && o04FridayOk && !readback.gateQueueItems.length ? 'PASS' : 'REVIEW_REQUIRED',
  database: config.expectedDb, actor: 'U-140 / project_manager / T-5 import owner', fileName, expectedEvents,
  batchReadback: readback.batch, eventCounts: readback.eventCounts, pairCounts: readback.pairCounts,
  segments, wrongSegments: wrong, o02May30Boundary: { s: boundaryS ?? null, p: boundaryP ?? null, touching: boundaryOk },
  o04FridayDoubleShift: { date: '2026-05-08', segments: o04Friday, workCodes: o04Friday.map(row => row.workCode), matchedByWorkCode: o04FridayOk },
  o04DailyBoundaries: o04Boundaries, gateQueueItems: readback.gateQueueItems,
  rule: 'FR-EMP-15 attribution step 1: unique punch work_code matching the active contract device_work_code; each segment preserves its entry_date.',
  sqlEvidence: raw.path,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/g62-import-2p.json'), `${JSON.stringify({ database: config.expectedDb, fileName, expectedEvents, preflight, preview, confirmation, cleaning, gate }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: gate.database, status: gate.status, events: gate.eventCounts.events, pairs: gate.pairCounts.pairs,
  segments: segments.length, wrongSegments: wrong.length, o02May30: gate.o02May30Boundary, o04FridayDoubleShift: gate.o04FridayDoubleShift,
  o04TouchingDays: o04Boundaries.filter(row => row.touching).length,
  gateQueueItems: readback.gateQueueItems.length, sqlEvidence: raw.path })}\n`)
if (gate.status !== 'PASS') throw new HarnessError('DATABASE', `CEMO05 two-person segment gate needs review before full import: ${JSON.stringify({ summary: { segments: segments.length, wrong: wrong.length }, boundaryOk, gateQueueItems: readback.gateQueueItems })}.`)

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type Manifest = { outputs: Record<string, { event_count: number; self_test: { passed: boolean } }>; alias_to_synthetic_badge: Record<string, string> }
type Person = { id: string; alias: string; name: string; jobNumber: string }
type Contract = { id: string; alias: string; contractKey: string; salaryRow: number; contractRole: string; payRate: string; deviceWorkCode: string }
type World = { scope: { site: { id: string; name: string }; department: { id: string; name: string } }; persons: Person[]; contracts: Contract[]; deviceAndBadges: { device: { serial: string } }; payrollSetup: { shifts: Array<{ name: string; start: string; end: string; crossesMidnight: boolean }> } }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gas05_202605' || config.apiPort !== 3620 || config.appPort !== 4793) {
  throw new HarnessError('CONFIGURATION', 'GAS05 two-person T-5 import requires the guarded world DB and API/app ports 3620/4793.')
}
const runDir = config.runDir
const punchesDir = path.resolve(runDir, '../../punches')
const fileName = 'GAS-2026-05-SYNTHETIC-2p.xlsx'
const fullFileName = 'GAS-2026-05-SYNTHETIC.xlsx'
const filePath = path.join(punchesDir, fileName)
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as World
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as Manifest
const expectedEvents = manifest.outputs[fileName]?.event_count
const cohort = ['G01', 'G04']
const artifactPath = path.join(runDir, 'data/stage2-gas05-import-2p.json')
const priorArtifact = (() => {
  try { return JSON.parse(readFileSync(artifactPath, 'utf8')) as { database: string; fileName: string; confirmation?: Record<string, any>; preview?: Record<string, any>; cleaning?: Record<string, any> } }
  catch { return null }
})()
const priorBatchId = priorArtifact?.database === config.expectedDb && priorArtifact.fileName === fileName
  ? String(priorArtifact.confirmation?.batchId ?? '') : ''
const contracts = world.contracts.filter(row => cohort.includes(row.alias))
if (expectedEvents !== 48 || manifest.outputs[fileName]?.self_test.passed !== true
  || Object.keys(manifest.alias_to_synthetic_badge).length !== 17 || contracts.length !== 2) {
  throw new HarnessError('CONFIGURATION', 'REF two-person fixture must attest 48 events, 17 badges, and one G01/G04 contract each.')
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
`, { name: 'stage2-gas05-t5-two-person-preflight', config }).result.trim()) as Record<string, unknown>
const cleanBoundary = preflight.priorBatches === 0 && preflight.deviceEvents === 0 && preflight.activePairs === 0
const retryBoundary = Boolean(priorBatchId) && preflight.priorBatches === 1 && preflight.deviceEvents === 48 && preflight.activePairs === 24
if (preflight.database !== config.expectedDb || preflight.site !== siteName || preflight.activeDeviceCount !== 1
  || (!cleanBoundary && !retryBoundary)) {
  throw new HarnessError('CONFIGURATION', `T-5 two-person import refused: DB is not at the accepted _snap_world boundary: ${JSON.stringify(preflight)}.`)
}

let preview: any = priorArtifact?.preview ?? null
let confirmation: any = priorArtifact?.confirmation ?? null
let cleaning: any = priorArtifact?.cleaning ?? null
const reusedPriorImport = retryBoundary
if (!reusedPriorImport) {
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-140' })
  try {
    const page = await loginAs(context, 'U-140', config)
    preview = await t5.uploadPreview(page, { filePath, deviceSerial: serial, templateName: 'BioTime export' }, {
      config, evidence: 'shot', evidenceKey: 'stage2-t5-gas05-two-person-preview',
    })
    if (preview.httpStatus < 200 || preview.httpStatus >= 300 || preview.summary.rows !== expectedEvents
      || preview.summary.valid !== expectedEvents || preview.summary.invalid !== 0 || !preview.summary.canConfirm || preview.summary.errors.length) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `T-5 two-person preview differs from the REF fixture: ${JSON.stringify(preview)}`)
    }
    confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'stage2-t5-gas05-two-person-imported' })
    if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
      throw new ProductError('API_NON_2XX', `T-5 two-person import returned HTTP ${confirmation.httpStatus}.`, { status: confirmation.httpStatus })
    }
    cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: confirmation.batchId }, { config })
  } finally {
    await closeContext(context)
    await browser.close()
  }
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
      pin.raw_badge,pin.person_id AS resolved_person_id,pin.resolution_status,pin.resolution_reason,
      pin.work_code,ec.device_work_code AS contract_work_code,ec.attendance_type,
      (SELECT json_build_object('id',ar.id,'contractId',ar.employment_contract_id,'entryDate',ar.entry_date::text,
        'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,'outOfRoster',ar.out_of_roster,
        'acceptedBy',ar.out_of_roster_accepted_by,'acceptedAt',ar.out_of_roster_accepted_at)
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
      'rawBadge',raw_badge,'resolvedPersonId',resolved_person_id,'resolutionStatus',resolution_status,'resolutionReason',resolution_reason,
      'workCode',work_code,'contractWorkCode',contract_work_code,'attendanceType',attendance_type,'attendance',attendance) ORDER BY job_number,entry_date,in_at) FROM segments),'[]'::json),
    'gateQueueItems',COALESCE((SELECT json_agg(json_build_object('id',qi.id,'kind',qi.kind,'status',qi.status,'period',qi.period,
      'subjectRef',qi.subject_ref,'evidence',qi.evidence,'candidates',qi.candidates,'resolutionNote',qi.resolution_note) ORDER BY qi.kind,qi.id)
      FROM review_queue_item qi WHERE qi.person_id IN (${personIds}) AND qi.status='open'
        AND qi.kind IN ('segment_conflict','cross_contract_overlap','attribution_ambiguous')),'[]'::json)
  )::text
`, { name: 'stage2-gas05-t5-two-person-segment-readback', config })
const readback = JSON.parse(raw.result.trim()) as {
  database: string; batch: Record<string, any>; eventCounts: { events: number; resolved: number; quarantined: number }
  pairCounts: { pairs: number; attributed: number; held: number }; segments: Array<Record<string, any>>; gateQueueItems: Array<Record<string, any>>
}
const personById = new Map(world.persons.map(person => [person.id, person]))
const contractById = new Map(world.contracts.map(contract => [contract.id, contract]))
const gas1WorkDates = new Set([1, 6, 7, 8, 9, 14, 15, 16, 17, 22, 23, 24, 25, 30, 31])
const gas2WorkDates = new Set([2, 3, 4, 5, 10, 11, 12, 13, 18, 19, 20, 21, 26, 27, 28, 29])
const phDates = new Set(['2026-05-25', '2026-05-26', '2026-05-27', '2026-05-28', '2026-05-29', '2026-05-30'])
const shifts = new Map(world.payrollSetup.shifts.map(shift => [shift.name, shift]))
const segments = readback.segments.map(segment => {
  const person = personById.get(segment.personId)
  const contract = contractById.get(segment.contractId)
  const alias = person?.alias ?? null
  const day = Number(segment.entryDate.slice(-2))
  const rosterWork = alias === 'G01' ? gas1WorkDates.has(day) : alias === 'G04' ? gas2WorkDates.has(day) : false
  const dayClass = phDates.has(segment.entryDate) && rosterWork ? 'public_holiday' : rosterWork ? 'work' : 'rest'
  const shiftName = alias === 'G01' ? 'gas1-day-12h' : alias === 'G04' ? 'gas2-night-12h' : 'unknown'
  const expectedBadge = manifest.alias_to_synthetic_badge[alias ?? ''] ?? null
  return { ...segment, alias, contractKey: contract?.contractKey ?? null, expectedBadge,
    shift: shifts.get(shiftName) ?? null, dayClass }
})
const wrong = segments.filter(segment => segment.contractId !== segment.attendance?.contractId
  || segment.entryDate !== segment.attendance?.entryDate || segment.heldByItemId !== null || !segment.attendance
  || segment.resolvedPersonId !== segment.personId || segment.resolutionStatus !== 'resolved'
  || segment.rawBadge !== segment.expectedBadge || segment.attendance.deviceSeconds !== segment.durationSeconds
  || segment.crossesMidnight !== (segment.alias === 'G04') || segment.attendanceType !== 'شفتات'
  || !segment.shift || segment.shift.nominalSeconds !== 43200)
const g04Ph = segments.find(segment => segment.alias === 'G04' && segment.entryDate === '2026-05-26')
const g04Boundary = segments.find(segment => segment.alias === 'G04' && segment.entryDate === '2026-05-29')
const boundaryOk = g04Ph?.inAt === '2026-05-26 20:00:00' && g04Ph?.outAt === '2026-05-27 08:00:00'
  && g04Ph?.entryDate === '2026-05-26' && g04Ph?.dayClass === 'public_holiday'
  && g04Boundary?.inAt === '2026-05-29 20:00:00' && g04Boundary?.outAt === '2026-05-30 08:00:00'
  && g04Boundary?.entryDate === '2026-05-29' && g04Boundary?.dayClass === 'public_holiday'
const gate = {
  status: readback.database === config.expectedDb && readback.batch?.rowCount === 48 && readback.eventCounts.events === 48
    && readback.pairCounts.pairs === 24 && readback.pairCounts.attributed === 24 && segments.length === 24 && wrong.length === 0 && boundaryOk && !readback.gateQueueItems.length ? 'PASS' : 'REVIEW_REQUIRED',
  database: config.expectedDb, actor: 'U-140 / project_manager / T-5 import owner', fileName, expectedEvents,
  importReusedPriorBatch: reusedPriorImport, batchReadback: readback.batch, eventCounts: readback.eventCounts, pairCounts: readback.pairCounts,
  segments, wrongSegments: wrong, gas2PublicHolidayPair: g04Ph ?? null, gas2PhEndBoundaryPair: g04Boundary ?? null,
  gateQueueItems: readback.gateQueueItems,
  rule: 'T-5 import preserves the source entry_date for overnight pairs (BR-5); PH classification follows the entry-date pattern class at the May 25–30 boundary (BR-5a).',
  sqlEvidence: raw.path,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(artifactPath, `${JSON.stringify({ database: config.expectedDb, fileName, expectedEvents, preflight, preview, confirmation, cleaning, gate }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: gate.database, status: gate.status, events: gate.eventCounts.events, pairs: gate.pairCounts.pairs,
  segments: segments.length, wrongSegments: wrong.length, g04Ph: gate.gas2PublicHolidayPair, g04Boundary: gate.gas2PhEndBoundaryPair,
  gateQueueItems: readback.gateQueueItems.length, sqlEvidence: raw.path })}\n`)
if (gate.status !== 'PASS') throw new HarnessError('DATABASE', `GAS05 two-person segment gate needs review before full import: ${JSON.stringify({ segments: segments.length, wrong: wrong.length, boundaryOk, gateQueueItems: readback.gateQueueItems })}.`)

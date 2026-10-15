import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type Manifest = { outputs: Record<string, { event_count: number; self_test: { passed: boolean } }>; alias_to_synthetic_badge: Record<string, string> }
type Person = { id: string; alias: string; nameAr: string; jobNumber: string }
type Contract = { id: string; alias: string; attendanceType: string; effectiveFrom: string; effectiveTo: string | null; patternAssignments: Array<{ patternCode: string }> }
type World = { scope: { site: { id: string; nameAr: string }; department: { id: string; nameAr: string } }; persons: Person[]; contracts: Contract[]; deviceAndBadges: { device: { serial: string } }; payrollSetup: { shifts: Array<{ id: string; nameAr: string; start: string; end: string; crossesMidnight: boolean; nominalSeconds: number }>; patterns: Array<{ code: string; mayDays: Array<{ date: string; kind: string; shiftName: string | null }> }> } }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_maint05_202605' || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 two-person T-5 import requires the guarded world DB and API/app ports 3640/4813.')
}
const runDir = config.runDir
const punchesDir = path.resolve(runDir, '../../punches')
const fileName = 'MAINT-2026-05-SYNTHETIC-2p.xlsx'
const fullFileName = 'MAINT-2026-05-SYNTHETIC.xlsx'
const filePath = path.join(punchesDir, fileName)
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world2.json'), 'utf8')) as World
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as Manifest
const expectedEvents = manifest.outputs[fileName]?.event_count
const cohort = ['N01', 'N25']
const artifactPath = path.join(runDir, 'data/stage2-maint05-import-2p.json')
const priorArtifact = (() => {
  try { return JSON.parse(readFileSync(artifactPath, 'utf8')) as { database: string; fileName: string; confirmation?: Record<string, any>; preview?: Record<string, any>; cleaning?: Record<string, any> } }
  catch { return null }
})()
const priorBatchId = priorArtifact?.database === config.expectedDb && priorArtifact.fileName === fileName
  ? String(priorArtifact.confirmation?.batchId ?? '') : ''
const contracts = world.contracts.filter(row => cohort.includes(row.alias))
if (expectedEvents !== 94 || manifest.outputs[fileName]?.self_test.passed !== true
  || Object.keys(manifest.alias_to_synthetic_badge).length !== 42 || contracts.length !== 2) {
  throw new HarnessError('CONFIGURATION', 'Maint two-person fixture must attest 94 events, 42 badges, and one N01/N25 contract each.')
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const serial = world.deviceAndBadges.device.serial
const siteName = world.scope.site.nameAr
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
`, { name: 'stage2-maint05-t5-two-person-preflight', config }).result.trim()) as Record<string, unknown>
const cleanBoundary = preflight.priorBatches === 0 && preflight.deviceEvents === 0 && preflight.activePairs === 0
const retryBoundary = Boolean(priorBatchId) && preflight.priorBatches === 1 && preflight.deviceEvents === 94 && preflight.activePairs === 47
if (preflight.database !== config.expectedDb || preflight.site !== siteName || preflight.activeDeviceCount !== 1
  || (!cleanBoundary && !retryBoundary)) {
  throw new HarnessError('CONFIGURATION', `T-5 two-person import refused: DB is not at the accepted _snap_world2 boundary: ${JSON.stringify(preflight)}.`)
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
      config, evidence: 'shot', evidenceKey: 'stage2-t5-maint05-two-person-preview',
    })
    if (preview.httpStatus < 200 || preview.httpStatus >= 300 || preview.summary.rows !== expectedEvents
      || preview.summary.valid !== expectedEvents || preview.summary.invalid !== 0 || !preview.summary.canConfirm || preview.summary.errors.length) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `T-5 two-person preview differs from the REF fixture: ${JSON.stringify(preview)}`)
    }
    confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'stage2-t5-maint05-two-person-imported' })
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
          AND ar.entry_date=pp.entry_date AND NOT ar.voided_by_reattribution LIMIT 1) AS attendance,
      (SELECT json_build_object('dayKind',rd.day_kind,'patternCode',rd.pattern_code,'rosterSeconds',rd.roster_seconds,'requiredSeconds',rd.required_seconds)
        FROM rostering_day(ARRAY[pp.employment_contract_id]::text[],pp.entry_date,pp.entry_date,'payroll') rd LIMIT 1) AS roster_day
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
      'workCode',work_code,'contractWorkCode',contract_work_code,'attendanceType',attendance_type,'attendance',attendance,'rosterDay',roster_day) ORDER BY job_number,entry_date,in_at) FROM segments),'[]'::json),
    'gateQueueItems',COALESCE((SELECT json_agg(json_build_object('id',qi.id,'kind',qi.kind,'status',qi.status,'period',qi.period,
      'subjectRef',qi.subject_ref,'evidence',qi.evidence,'candidates',qi.candidates,'resolutionNote',qi.resolution_note) ORDER BY qi.kind,qi.id)
      FROM review_queue_item qi WHERE qi.person_id IN (${personIds}) AND qi.status='open'
        AND qi.kind IN ('segment_conflict','cross_contract_overlap','attribution_ambiguous')),'[]'::json)
  )::text
`, { name: 'stage2-maint05-t5-two-person-segment-readback', config })
const readback = JSON.parse(raw.result.trim()) as {
  database: string; batch: Record<string, any>; eventCounts: { events: number; resolved: number; quarantined: number }
  pairCounts: { pairs: number; attributed: number; held: number }; segments: Array<Record<string, any>>; gateQueueItems: Array<Record<string, any>>
}
const personById = new Map(world.persons.map(person => [person.id, person]))
const contractById = new Map(world.contracts.map(contract => [contract.id, contract]))
const patternByCode = new Map(world.payrollSetup.patterns.map(pattern => [pattern.code, pattern]))
const shiftByName = new Map(world.payrollSetup.shifts.map(shift => [shift.nameAr, shift]))
const segments = readback.segments.map(segment => {
  const person = personById.get(segment.personId)
  const contract = contractById.get(segment.contractId)
  const alias = person?.alias ?? null
  const expectedPatternCode = contract?.patternAssignments?.[0]?.patternCode ?? null
  const pattern = expectedPatternCode ? patternByCode.get(expectedPatternCode) : undefined
  const expectedDay = pattern?.mayDays.find(row => row.date === segment.entryDate)
  const shift = expectedDay?.shiftName ? shiftByName.get(expectedDay.shiftName) ?? null : null
  const expectedBadge = manifest.alias_to_synthetic_badge[alias ?? ''] ?? null
  return { ...segment, alias, expectedType: 'شهري', expectedPatternCode, expectedDayClass: expectedDay?.kind ?? null,
    expectedShiftName: expectedDay?.shiftName ?? null, expectedNominalSeconds: shift?.nominalSeconds ?? null,
    effectiveFrom: contract?.effectiveFrom ?? null, effectiveTo: contract?.effectiveTo ?? null,
    expectedBadge, shift, dayClass: segment.rosterDay?.dayKind ?? null }
})
const wrong = segments.filter(segment => segment.contractId !== segment.attendance?.contractId
  || segment.entryDate !== segment.attendance?.entryDate || segment.heldByItemId !== null || !segment.attendance
  || segment.resolvedPersonId !== segment.personId || segment.resolutionStatus !== 'resolved'
  || segment.rawBadge !== segment.expectedBadge || segment.attendance.deviceSeconds !== segment.durationSeconds
  || segment.attendanceType !== segment.expectedType || segment.dayClass !== segment.expectedDayClass
  || (segment.expectedShiftName ? (!segment.shift || segment.shift.nominalSeconds !== segment.expectedNominalSeconds
    || segment.shift.nameAr !== segment.expectedShiftName) : segment.shift !== null)
  || segment.effectiveFrom !== '2026-05-01' || segment.effectiveTo !== null)
const n25May1Rest = segments.find(segment => segment.alias === 'N25' && segment.entryDate === '2026-05-01')
const n25May2Rest = segments.find(segment => segment.alias === 'N25' && segment.entryDate === '2026-05-02')
const n01May25Ph = segments.find(segment => segment.alias === 'N01' && segment.entryDate === '2026-05-25')
const sampleGate = n25May1Rest?.dayClass === 'rest' && n25May2Rest?.dayClass === 'rest'
  && n25May1Rest?.inAt === '2026-05-01 08:00:00' && n25May1Rest?.outAt === '2026-05-01 19:00:00'
  && n25May2Rest?.inAt === '2026-05-02 08:00:00' && n25May2Rest?.outAt === '2026-05-02 19:00:00'
  && n25May1Rest?.attendance?.outOfRoster === true && n25May1Rest?.attendance?.payableSeconds === 0 && n25May1Rest?.attendance?.acceptedBy === null
  && n25May2Rest?.attendance?.outOfRoster === true && n25May2Rest?.attendance?.payableSeconds === 0 && n25May2Rest?.attendance?.acceptedBy === null
  && n01May25Ph?.dayClass === 'public_holiday' && n01May25Ph?.inAt === '2026-05-25 08:00:00'
  && n01May25Ph?.outAt === '2026-05-25 19:00:00'
const gate = {
  status: readback.database === config.expectedDb && readback.batch?.rowCount === 94 && readback.eventCounts.events === 94
    && readback.pairCounts.pairs === 47 && readback.pairCounts.attributed === 47 && segments.length === 47 && wrong.length === 0 && sampleGate && !readback.gateQueueItems.length ? 'PASS' : 'REVIEW_REQUIRED',
  database: config.expectedDb, actor: 'U-140 / project_manager / T-5 import owner', fileName, expectedEvents,
  importReusedPriorBatch: reusedPriorImport, batchReadback: readback.batch, eventCounts: readback.eventCounts, pairCounts: readback.pairCounts,
  segments, wrongSegments: wrong, n25May1RestDayWorkPair: n25May1Rest ?? null, n25May2RestDayWorkPair: n25May2Rest ?? null, n01May25PublicHolidayPair: n01May25Ph ?? null,
  gateQueueItems: readback.gateQueueItems,
  rule: 'T-5 preserves entry date and contract attribution (BR-5); N25 May 1–2 remain rest-day work and N01 May 25 follows the public-holiday pattern class.',
  sqlEvidence: raw.path,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(artifactPath, `${JSON.stringify({ database: config.expectedDb, fileName, expectedEvents, preflight, preview, confirmation, cleaning, gate }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: gate.database, status: gate.status, events: gate.eventCounts.events, pairs: gate.pairCounts.pairs,
  segments: segments.length, wrongSegments: wrong.length, n25May1: gate.n25May1RestDayWorkPair, n25May2: gate.n25May2RestDayWorkPair, n01Ph: gate.n01May25PublicHolidayPair,
  gateQueueItems: readback.gateQueueItems.length, sqlEvidence: raw.path })}\n`)
if (gate.status !== 'PASS') throw new HarnessError('DATABASE', `MAINT05 two-person segment gate needs review before full import: ${JSON.stringify({ segments: segments.length, wrong: wrong.length, sampleGate, gateQueueItems: readback.gateQueueItems })}.`)

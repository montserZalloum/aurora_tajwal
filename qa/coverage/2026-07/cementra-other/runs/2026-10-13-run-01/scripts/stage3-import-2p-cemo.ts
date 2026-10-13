import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type Manifest = {
  outputs: Record<string, { event_count: number; self_test: { passed: boolean } }>
  alias_to_synthetic_badge: Record<string, string>
}
type World = { moneyInputsPerContract: Array<{
  alias: string; contractKey: string; contractId: string; role: string; salaryRow: number; rateJodPerHour: string
}> }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', 'CEMO 2-person T-5 import requires tajwal_qa_cemo_202607 on ports 3590/4763.')
}

const runDir = config.runDir
const punchesDir = path.resolve(runDir, '../../punches')
const fileName = 'CEMENTRA-OTHER-2026-07-SYNTHETIC-2p.xlsx'
const filePath = path.join(punchesDir, fileName)
const deviceSerial = 'CEMO-OTHER-SYNTH-01'
const siteName = 'سمنترا — الأقسام الأخرى'
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as Manifest
const expectedEvents = manifest.outputs[fileName]?.event_count
if (expectedEvents !== 158 || manifest.outputs[fileName]?.self_test.passed !== true
  || Object.keys(manifest.alias_to_synthetic_badge).length !== 14) {
  throw new HarnessError('CONFIGURATION', 'REF 2-person file must attest 158 events, 14 badges, and a passing self-check.')
}
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world-wc.json'), 'utf8')) as World
const c07Contracts = world.moneyInputsPerContract.filter((row) => row.alias === 'C07')
const c07P = c07Contracts.find((row) => row.contractKey === 'C07-R35')
const c07S = c07Contracts.find((row) => row.contractKey === 'C07-R36')
if (!c07P || !c07S || c07P.role !== 'primary' || c07S.role !== 'second'
  || c07P.rateJodPerHour !== '2.2500' || c07S.rateJodPerHour !== '1.2500') {
  throw new HarnessError('CONFIGURATION', `C07 contract readback does not match the gate inputs: ${JSON.stringify(c07Contracts)}.`)
}

const preflightRaw = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'site', (SELECT s.name_ar FROM device d JOIN site s ON s.id=d.site_id WHERE d.serial='${deviceSerial}' AND d.retired_at IS NULL),
    'active_device_count', (SELECT count(*)::int FROM device WHERE serial='${deviceSerial}' AND retired_at IS NULL),
    'prior_batches', (SELECT count(*)::int FROM import_batch WHERE source_file_name IN (
      '${fileName}', 'CEMENTRA-OTHER-2026-07-SYNTHETIC.xlsx') AND device_id=(SELECT id FROM device WHERE serial='${deviceSerial}' AND retired_at IS NULL LIMIT 1)),
    'device_events', (SELECT count(*)::int FROM punch_event WHERE device_serial='${deviceSerial}'),
    'device_pairs', (SELECT count(*)::int FROM punch_pair WHERE import_batch_id IN (
      SELECT id FROM import_batch WHERE device_id=(SELECT id FROM device WHERE serial='${deviceSerial}' AND retired_at IS NULL LIMIT 1)))
  )::text
`, { name: 'stage3-cemo-t5-two-person-preflight', config }).result.trim()
const preflight = JSON.parse(preflightRaw) as {
  database: string; site: string | null; active_device_count: number; prior_batches: number; device_events: number; device_pairs: number
}
if (preflight.database !== config.expectedDb || preflight.site !== siteName || preflight.active_device_count !== 1
  || preflight.prior_batches !== 0 || preflight.device_events !== 0 || preflight.device_pairs !== 0) {
  throw new HarnessError('CONFIGURATION', `T-5 2-person import refused by the _snap_world gate: ${JSON.stringify(preflight)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let preview: Awaited<ReturnType<typeof t5.uploadPreview>> | null = null
let confirmation: Awaited<ReturnType<typeof t5.confirmImport>> | null = null
let cleaning: Awaited<ReturnType<typeof t5.readCleaningReport>> | null = null
try {
  const page = await loginAs(context, 'U-140', config)
  preview = await t5.uploadPreview(page, { filePath, deviceSerial, templateName: 'BioTime export' }, {
    config, evidence: 'shot', evidenceKey: 'stage3-t5-cemo-two-person-preview',
  })
  const accepted = preview.httpStatus >= 200 && preview.httpStatus < 300
    && preview.summary.rows === expectedEvents
    && preview.summary.valid === expectedEvents
    && preview.summary.invalid === 0
    && preview.summary.canConfirm
    && preview.summary.errors.length === 0
  if (!accepted) throw new ProductError('UI_FEEDBACK_MISMATCH', `T-5 CEMO 2-person format check failed: ${JSON.stringify(preview)}`)
  confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'stage3-t5-cemo-two-person-imported' })
  if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
    throw new ProductError('API_NON_2XX', `T-5 CEMO 2-person import confirm returned HTTP ${confirmation.httpStatus}.`, { status: confirmation.httpStatus })
  }
  cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: confirmation.batchId }, { config })
} finally {
  await closeContext(context)
  await browser.close()
}

const batchId = confirmation!.batchId!.replaceAll("'", "''")
const readbackRaw = readonlyQuery(`
  WITH batch AS (
    SELECT ib.id, ib.status, ib.row_count, ib.inserted_count, ib.quarantined_count,
           ib.source_file_name, ib.device_id, d.serial, s.name_ar AS site_name
      FROM import_batch ib JOIN device d ON d.id=ib.device_id JOIN site s ON s.id=d.site_id
     WHERE ib.id='${batchId}'
  ), c07 AS (
    SELECT p.id AS person_id
      FROM person p WHERE p.master_job_number='90006'
  )
  SELECT json_build_object(
    'database', current_database(),
    'batch', (SELECT json_build_object('id',id,'status',status,'rowCount',row_count,'insertedCount',inserted_count,
      'quarantinedCount',quarantined_count,'sourceFileName',source_file_name,'deviceSerial',serial,'siteName',site_name) FROM batch),
    'eventCounts', (SELECT json_build_object('events',count(*)::int,
      'resolved',count(*) FILTER (WHERE pe.resolution_status='resolved')::int,
      'quarantined',count(*) FILTER (WHERE pe.resolution_status='quarantined')::int)
      FROM punch_event pe WHERE pe.import_batch_id='${batchId}'),
    'pairCounts', (SELECT json_build_object('pairs',count(*)::int,
      'attributed',count(*) FILTER (WHERE pp.person_id IS NOT NULL AND pp.employment_contract_id IS NOT NULL)::int,
      'held',count(*) FILTER (WHERE pp.held_by_item_id IS NOT NULL)::int)
      FROM punch_pair pp WHERE pp.import_batch_id='${batchId}'),
    'c07Segments', COALESCE((
      SELECT json_agg(json_build_object(
        'pairId',pp.id, 'entryDate',pp.entry_date::text,
        'inAt',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
        'outAt',to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
        'durationSeconds',pp.duration_seconds, 'crossesMidnight',pp.crosses_midnight,
        'personId',pp.person_id,'contractId',pp.employment_contract_id,'pairingMethod',pp.pairing_method,
        'heldByItemId',pp.held_by_item_id,'reviewItemId',pp.review_item_id,
        'inWorkCode',pin.work_code,'inWorkCodeAlias',pin.work_code_alias,
        'outWorkCode',pout.work_code,'outWorkCodeAlias',pout.work_code_alias,
        'attendance', (SELECT json_build_object('id',ar.id,'entryDate',ar.entry_date::text,
          'contractId',ar.employment_contract_id,'deviceSeconds',ar.device_seconds,
          'payableSeconds',ar.payable_seconds,'outOfRoster',ar.out_of_roster)
          FROM attendance_record ar WHERE ar.person_id=pp.person_id AND ar.employment_contract_id=pp.employment_contract_id
            AND ar.entry_date=pp.entry_date AND ar.voided_by_reattribution=false LIMIT 1)
      ) ORDER BY pp.entry_date, pp.in_at)
      FROM punch_pair pp JOIN c07 ON pp.person_id=c07.person_id
      LEFT JOIN punch_event pin ON pin.id=pp.in_event_id AND pin.punched_at=pp.in_event_punched_at
      LEFT JOIN punch_event pout ON pout.id=pp.out_event_id AND pout.punched_at=pp.out_event_punched_at
      WHERE pp.import_batch_id='${batchId}'
    ), '[]'::json),
    'c07OpenQueueItems', COALESCE((
      SELECT json_agg(json_build_object('id',rq.id,'kind',rq.kind,'status',rq.status,
        'subjectRef',rq.subject_ref,'evidence',rq.evidence,'resolutionKind',rq.resolution_kind,
        'resolutionRef',rq.resolution_ref,'resolutionNote',rq.resolution_note)
        ORDER BY rq.kind,rq.id)
      FROM review_queue_item rq JOIN c07 ON rq.person_id=c07.person_id
      WHERE rq.status <> 'resolved' AND rq.period='2026-07'
    ), '[]'::json)
  )::text
`, { name: 'stage3-cemo-t5-two-person-readback', config }).result.trim()
const readback = JSON.parse(readbackRaw) as {
  database: string
  batch: { id: string; status: string; rowCount: number; insertedCount: number; quarantinedCount: number; sourceFileName: string; deviceSerial: string; siteName: string } | null
  eventCounts: { events: number; resolved: number; quarantined: number }
  pairCounts: { pairs: number; attributed: number; held: number }
  c07Segments: Array<Record<string, unknown> & { entryDate: string; inAt: string; outAt: string; contractId: string | null; heldByItemId: string | null; attendance: Record<string, unknown> | null }>
  c07OpenQueueItems: Array<Record<string, unknown>>
}
if (readback.database !== config.expectedDb || !readback.batch
  || !['completed', 'completed_with_warnings'].includes(readback.batch.status)
  || readback.batch.rowCount !== expectedEvents || readback.batch.sourceFileName !== fileName
  || readback.batch.deviceSerial !== deviceSerial || readback.batch.siteName !== siteName
  || readback.eventCounts.events !== expectedEvents) {
  throw new HarnessError('DATABASE', `T-5 CEMO 2-person import readback mismatch: ${JSON.stringify(readback)}.`)
}

const rateByContract = new Map([[c07P.contractId, c07P.rateJodPerHour], [c07S.contractId, c07S.rateJodPerHour]])
const annotatedSegments = readback.c07Segments.map((segment) => ({
  ...segment,
  contractKey: segment.contractId === c07P.contractId ? 'C07:P' : segment.contractId === c07S.contractId ? 'C07:S' : null,
  hourlyRate: segment.contractId ? rateByContract.get(segment.contractId) ?? null : null,
}))
const expectedC07Shape = annotatedSegments.length === 62
  && annotatedSegments.every((segment) => segment.contractId !== null && segment.heldByItemId === null && segment.attendance !== null)
  && annotatedSegments.filter((segment) => segment.inAt.slice(11, 16) === '08:00').every((segment) => segment.contractId === c07P.contractId)
  && annotatedSegments.filter((segment) => segment.inAt.slice(11, 16) === '16:00').every((segment) => segment.contractId === c07S.contractId)
const gate = {
  status: expectedC07Shape ? 'PASS' : 'REVIEW_REQUIRED',
  expectedSegments: 62,
  actualSegments: annotatedSegments.length,
  expected: { morning: { contractKey: 'C07:P', contractId: c07P.contractId, rateJodPerHour: c07P.rateJodPerHour, window: '08:00–16:00' }, evening: { contractKey: 'C07:S', contractId: c07S.contractId, rateJodPerHour: c07S.rateJodPerHour, window: '16:00–00:00 next day' } },
  readback: annotatedSegments,
  openQueueItems: readback.c07OpenQueueItems,
  note: 'Full import must remain gated until every C07 segment is attributed or its named queue route has been tried and read back.',
}
const output = {
  database: config.expectedDb,
  actor: 'U-140/project_manager; T-5 device import owner',
  fileName,
  expectedEvents,
  fixtureSelfCheckPassed: true,
  preflight,
  preview,
  confirmation,
  cleaning,
  batchReadback: readback.batch,
  eventCounts: readback.eventCounts,
  pairCounts: readback.pairCounts,
  c07AttributionGate: gate,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage3-import-2p.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, fileName, batch: readback.batch, eventCounts: readback.eventCounts, pairCounts: readback.pairCounts, c07Attribution: gate.status, c07Segments: annotatedSegments.length, c07OpenQueueItems: readback.c07OpenQueueItems.length })}\n`)

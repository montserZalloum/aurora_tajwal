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
type World = { persons: Array<{ id: string; alias: string; jobNumber: string }> }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 two-person T-5 import requires tajwal_qa_cem05_202605 on ports 3600/4773.')
}
const runDir = config.runDir
const punchesDir = path.resolve(runDir, '../../punches')
const fileName = 'CEMENTRA-2026-05-SYNTHETIC-2p.xlsx'
const filePath = path.join(punchesDir, fileName)
const deviceSerial = 'CEM05-MAY-SYNTH-01'
const siteName = 'سمنترا — الراجحي'
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as Manifest
const expectedEvents = manifest.outputs[fileName]?.event_count
const expectedTwoPeople = ['M01', 'M04']
if (expectedEvents !== 94 || manifest.outputs[fileName]?.self_test.passed !== true
  || expectedTwoPeople.some(alias => !manifest.alias_to_synthetic_badge[alias])) {
  throw new HarnessError('CONFIGURATION', 'CEM05 2-person fixture must attest 94 events, M01/M04 badges, and a passing self-check.')
}
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as World
const personByAlias = new Map(world.persons.map(person => [person.alias, person]))
const probes = [
  { alias: 'M04', date: '2026-05-04', expectedHours: 16 },
  { alias: 'M01', date: '2026-05-11', expectedHours: 24 },
]
if (world.persons.length !== 60 || probes.some(row => !personByAlias.has(row.alias))) {
  throw new HarnessError('CONFIGURATION', 'CEM05 import world must contain M01/M04 in the 60-person world.')
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const preflight = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'site', (SELECT s.name_ar FROM device d JOIN site s ON s.id=d.site_id WHERE d.serial=${q(deviceSerial)} AND d.retired_at IS NULL),
    'activeDeviceCount', (SELECT count(*)::int FROM device WHERE serial=${q(deviceSerial)} AND retired_at IS NULL),
    'priorBatches', (SELECT count(*)::int FROM import_batch WHERE source_file_name IN
      (${q(fileName)}, 'CEMENTRA-2026-05-SYNTHETIC.xlsx')
      AND device_id=(SELECT id FROM device WHERE serial=${q(deviceSerial)} AND retired_at IS NULL LIMIT 1)),
    'deviceEvents', (SELECT count(*)::int FROM punch_event WHERE device_serial=${q(deviceSerial)}),
    'devicePairs', (SELECT count(*)::int FROM punch_pair pp JOIN import_batch ib ON ib.id=pp.import_batch_id
      WHERE ib.device_id=(SELECT id FROM device WHERE serial=${q(deviceSerial)} AND retired_at IS NULL LIMIT 1))
  )::text
`, { name: 'stage2-cem05-t5-two-person-preflight', config }).result.trim()) as {
  database: string; site: string | null; activeDeviceCount: number; priorBatches: number; deviceEvents: number; devicePairs: number
}
if (preflight.database !== config.expectedDb || preflight.site !== siteName || preflight.activeDeviceCount !== 1
  || preflight.priorBatches !== 0 || preflight.deviceEvents !== 0 || preflight.devicePairs !== 0) {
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
    config, evidence: 'shot', evidenceKey: 'stage2-t5-cem05-two-person-preview',
  })
  const accepted = preview.httpStatus >= 200 && preview.httpStatus < 300
    && preview.summary.rows === expectedEvents
    && preview.summary.valid === expectedEvents
    && preview.summary.invalid === 0
    && preview.summary.canConfirm
    && preview.summary.errors.length === 0
  if (!accepted) throw new ProductError('UI_FEEDBACK_MISMATCH', `T-5 CEM05 2-person format check failed: ${JSON.stringify(preview)}`)
  confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'stage2-t5-cem05-two-person-imported' })
  if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
    throw new ProductError('API_NON_2XX', `T-5 CEM05 2-person import confirm returned HTTP ${confirmation.httpStatus}.`, { status: confirmation.httpStatus })
  }
  cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: confirmation.batchId }, { config })
} finally {
  await closeContext(context)
  await browser.close()
}

const batchId = confirmation!.batchId!
const dayConditions = probes.map(row => `(${q(row.alias)}, ${q(personByAlias.get(row.alias)!.id)}, DATE ${q(row.date)}, ${row.expectedHours})`).join(',')
const readbackRaw = readonlyQuery(`
  WITH batch AS (
    SELECT ib.id, ib.status, ib.row_count, ib.inserted_count, ib.quarantined_count,
      ib.source_file_name, d.serial, s.name_ar AS site_name
    FROM import_batch ib JOIN device d ON d.id=ib.device_id JOIN site s ON s.id=d.site_id WHERE ib.id=${q(batchId)}
  ), probe(alias, person_id, entry_date, expected_hours) AS (VALUES ${dayConditions})
  SELECT json_build_object(
    'database', current_database(),
    'batch', (SELECT json_build_object('id',id,'status',status,'rowCount',row_count,'insertedCount',inserted_count,
      'quarantinedCount',quarantined_count,'sourceFileName',source_file_name,'deviceSerial',serial,'siteName',site_name) FROM batch),
    'eventCounts', (SELECT json_build_object('events',count(*)::int,
      'resolved',count(*) FILTER (WHERE pe.resolution_status='resolved')::int,
      'quarantined',count(*) FILTER (WHERE pe.resolution_status='quarantined')::int)
      FROM punch_event pe WHERE pe.import_batch_id=${q(batchId)}),
    'pairCounts', (SELECT json_build_object('pairs',count(*)::int,
      'attributed',count(*) FILTER (WHERE pp.person_id IS NOT NULL AND pp.employment_contract_id IS NOT NULL)::int,
      'held',count(*) FILTER (WHERE pp.held_by_item_id IS NOT NULL)::int)
      FROM punch_pair pp WHERE pp.import_batch_id=${q(batchId)}),
    'dayProbes', COALESCE((SELECT json_agg(json_build_object(
      'alias', pr.alias, 'entryDate', pp.entry_date::text,
      'inAt', to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
      'outAt', to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
      'durationSeconds', pp.duration_seconds, 'crossesMidnight', pp.crosses_midnight,
      'personId', pp.person_id, 'contractId', pp.employment_contract_id,
      'heldByItemId', pp.held_by_item_id,
      'attendanceRows', (SELECT count(*)::int FROM attendance_record ar WHERE ar.person_id=pp.person_id
        AND ar.employment_contract_id=pp.employment_contract_id AND ar.entry_date=pp.entry_date AND NOT ar.voided_by_reattribution),
      'attendance', (SELECT json_build_object('id',ar.id,'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,
        'outOfRoster',ar.out_of_roster) FROM attendance_record ar WHERE ar.person_id=pp.person_id
        AND ar.employment_contract_id=pp.employment_contract_id AND ar.entry_date=pp.entry_date AND NOT ar.voided_by_reattribution LIMIT 1)
    ) ORDER BY pp.entry_date, pp.in_at)
      FROM probe pr JOIN punch_pair pp ON pp.person_id=pr.person_id AND pp.entry_date=pr.entry_date
      WHERE pp.import_batch_id=${q(batchId)}), '[]'::json)
  )::text
`, { name: 'stage2-cem05-t5-two-person-readback', config })
const readback = JSON.parse(readbackRaw.result.trim()) as {
  database: string
  batch: { id: string; status: string; rowCount: number; insertedCount: number; quarantinedCount: number; sourceFileName: string; deviceSerial: string; siteName: string } | null
  eventCounts: { events: number; resolved: number; quarantined: number }
  pairCounts: { pairs: number; attributed: number; held: number }
  dayProbes: Array<{ alias: string; entryDate: string; inAt: string; outAt: string; durationSeconds: number; crossesMidnight: boolean; heldByItemId: string | null; attendanceRows: number; attendance: { id: string; deviceSeconds: number; payableSeconds: number; outOfRoster: boolean } | null }>
}
if (readback.database !== config.expectedDb || !readback.batch
  || !['completed', 'completed_with_warnings'].includes(readback.batch.status)
  || readback.batch.rowCount !== expectedEvents || readback.batch.sourceFileName !== fileName
  || readback.batch.deviceSerial !== deviceSerial || readback.batch.siteName !== siteName
  || readback.eventCounts.events !== expectedEvents || readback.pairCounts.pairs !== 47) {
  throw new HarnessError('DATABASE', `CEM05 T-5 2-person import readback mismatch: ${JSON.stringify(readback)}.`)
}
const annotatedProbes = readback.dayProbes.map(row => ({ ...row, expectedHours: probes.find(p => p.alias === row.alias)!.expectedHours }))
const probeMismatch = annotatedProbes.filter(row => row.durationSeconds !== row.expectedHours * 3600
  || row.entryDate !== probes.find(p => p.alias === row.alias)!.date
  || row.attendanceRows !== 1 || !row.attendance || row.attendance.deviceSeconds !== row.expectedHours * 3600
  || row.attendance.payableSeconds !== row.expectedHours * 3600 || row.heldByItemId !== null)
if (annotatedProbes.length !== 2 || probeMismatch.length) {
  throw new HarnessError('DATABASE', `CEM05 16h/24h pair readback differs from fixture expectations: ${JSON.stringify({ annotatedProbes, probeMismatch })}.`)
}
const output = {
  database: config.expectedDb, actor: 'U-140 / project_manager / T-5 device import owner', siteName, deviceSerial, fileName,
  expectedEvents, fixtureSelfCheckPassed: true, preflight, preview, confirmation, cleaning,
  batchReadback: readback.batch, eventCounts: readback.eventCounts, pairCounts: readback.pairCounts,
  dayProbes: annotatedProbes, sqlEvidence: readbackRaw.path,
  findings: [
    { alias: 'M04', date: '2026-05-04', hours: 16, type: 'monthly 16h pair', readback: annotatedProbes.find(row => row.alias === 'M04') },
    { alias: 'M01', date: '2026-05-11', hours: 24, type: 'daily-wage 24h synthetic span', readback: annotatedProbes.find(row => row.alias === 'M01') },
  ],
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-import-2p-cem05.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, fileName, batch: readback.batch, eventCounts: readback.eventCounts, pairCounts: readback.pairCounts, dayProbes: annotatedProbes, sqlEvidence: readbackRaw.path })}\n`)

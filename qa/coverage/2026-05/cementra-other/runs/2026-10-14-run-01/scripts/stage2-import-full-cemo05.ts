import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type Manifest = { outputs: Record<string, { event_count: number; self_test: { passed: boolean } }> }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo05_202605' || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new HarnessError('CONFIGURATION', 'CEMO05 full T-5 import requires the guarded world DB and API/app ports 3610/4783.')
}
const runDir = config.runDir
const punchesDir = path.resolve(runDir, '../../punches')
const fileName = 'CEMENTRA-OTHER-2026-05-SYNTHETIC.xlsx'
const twoPersonFile = 'CEMENTRA-OTHER-2026-05-SYNTHETIC-2p.xlsx'
const filePath = path.join(punchesDir, fileName)
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { name: string } }; deviceAndBadges: { device: { serial: string } }
}
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as Manifest
const expectedEvents = manifest.outputs[fileName]?.event_count
const gate = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-cemo05-import-2p.json'), 'utf8')) as {
  database: string; gate: { status: string; batchReadback: { id: string; status: string; rowCount: number }; eventCounts: { events: number }; pairCounts: { pairs: number } }
}
if (expectedEvents !== 478 || manifest.outputs[fileName]?.self_test.passed !== true
  || gate.database !== config.expectedDb || gate.gate.status !== 'PASS' || gate.gate.batchReadback.rowCount !== 208
  || gate.gate.eventCounts.events !== 208 || gate.gate.pairCounts.pairs !== 104) {
  throw new HarnessError('CONFIGURATION', `Full import is gated until the 208-event O02/O04 attribution readback passes: ${JSON.stringify({ expectedEvents, gate: gate.gate?.status })}.`)
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const serial = world.deviceAndBadges.device.serial
const siteName = world.scope.site.name
const preflight = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),
    'site',(SELECT s.name_ar FROM device d JOIN site s ON s.id=d.site_id WHERE d.serial=${q(serial)} AND d.retired_at IS NULL),
    'twoPersonBatch',(SELECT json_build_object('id',ib.id,'status',ib.status,'rowCount',ib.row_count)
      FROM import_batch ib JOIN device d ON d.id=ib.device_id WHERE d.serial=${q(serial)} AND ib.source_file_name=${q(twoPersonFile)} ORDER BY ib.imported_at DESC LIMIT 1),
    'fullBatchCount',(SELECT count(*)::int FROM import_batch ib JOIN device d ON d.id=ib.device_id
      WHERE d.serial=${q(serial)} AND ib.source_file_name=${q(fileName)}),
    'deviceEvents',(SELECT count(*)::int FROM punch_event WHERE device_serial=${q(serial)}),
    'activePairs',(SELECT count(*)::int FROM punch_pair pp JOIN import_batch ib ON ib.id=pp.import_batch_id JOIN device d ON d.id=ib.device_id
      WHERE d.serial=${q(serial)} AND pp.superseded_by_pair_id IS NULL)
  )::text
`, { name: 'stage2-cemo05-t5-full-import-preflight', config }).result.trim()) as Record<string, any>
if (preflight.database !== config.expectedDb || preflight.site !== siteName || preflight.fullBatchCount !== 0
  || preflight.deviceEvents !== 208 || preflight.activePairs !== 104 || preflight.twoPersonBatch?.id !== gate.gate.batchReadback.id
  || preflight.twoPersonBatch?.rowCount !== 208 || !['completed', 'completed_with_warnings'].includes(preflight.twoPersonBatch.status)) {
  throw new HarnessError('CONFIGURATION', `Full import refused by the two-person-first gate: ${JSON.stringify(preflight)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let preview: Awaited<ReturnType<typeof t5.uploadPreview>> | null = null
let confirmation: Awaited<ReturnType<typeof t5.confirmImport>> | null = null
let cleaning: Awaited<ReturnType<typeof t5.readCleaningReport>> | null = null
try {
  const page = await loginAs(context, 'U-140', config)
  preview = await t5.uploadPreview(page, { filePath, deviceSerial: serial, templateName: 'BioTime export' }, {
    config, evidence: 'shot', evidenceKey: 'stage2-t5-cemo05-full-preview',
  })
  if (preview.httpStatus < 200 || preview.httpStatus >= 300 || preview.summary.rows !== expectedEvents
    || preview.summary.valid !== expectedEvents || preview.summary.invalid !== 0 || !preview.summary.canConfirm || preview.summary.errors.length) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', `T-5 full-file preview differs from the REF fixture: ${JSON.stringify(preview)}`)
  }
  confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'stage2-t5-cemo05-full-imported' })
  if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
    throw new ProductError('API_NON_2XX', `T-5 full import returned HTTP ${confirmation.httpStatus}.`, { status: confirmation.httpStatus })
  }
  cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: confirmation.batchId }, { config })
} finally {
  await closeContext(context)
  await browser.close()
}

const raw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'id',ib.id,'status',ib.status,'rowCount',ib.row_count,
    'insertedCount',ib.inserted_count,'quarantinedCount',ib.quarantined_count,'sourceFileName',ib.source_file_name,
    'deviceSerial',d.serial,'siteName',s.name_ar,
    'eventRowsInBatch',(SELECT count(*)::int FROM punch_event pe WHERE pe.import_batch_id=ib.id),
    'uniqueDeviceEvents',(SELECT count(*)::int FROM punch_event pe WHERE pe.device_serial=d.serial),
    'resolvedEvents',(SELECT count(*)::int FROM punch_event pe WHERE pe.import_batch_id=ib.id AND pe.resolution_status='resolved'),
    'quarantinedEvents',(SELECT count(*)::int FROM punch_event pe WHERE pe.import_batch_id=ib.id AND pe.resolution_status='quarantined'),
    'activePairs',(SELECT count(*)::int FROM punch_pair pp JOIN import_batch origin ON origin.id=pp.import_batch_id
      WHERE origin.device_id=d.id AND pp.superseded_by_pair_id IS NULL))::text
  FROM import_batch ib JOIN device d ON d.id=ib.device_id JOIN site s ON s.id=d.site_id WHERE ib.id=${q(confirmation!.batchId!)}
`, { name: 'stage2-cemo05-t5-full-import-readback', config })
const batchReadback = JSON.parse(raw.result.trim()) as Record<string, any>
const valid = batchReadback.database === config.expectedDb && ['completed', 'completed_with_warnings'].includes(batchReadback.status)
  && batchReadback.rowCount === 478 && batchReadback.insertedCount === 270 && batchReadback.quarantinedCount === 0
  && batchReadback.sourceFileName === fileName && batchReadback.deviceSerial === serial && batchReadback.siteName === siteName
  && batchReadback.eventRowsInBatch === 270 && batchReadback.uniqueDeviceEvents === 478 && batchReadback.activePairs === 239
const report = { database: config.expectedDb, actor: 'U-140 / project_manager / T-5 import owner', fileName, twoPersonFile,
  expectedEvents, fixtureSelfCheckPassed: true, twoPersonGate: gate.gate.status, preflight, preview, confirmation, cleaning,
  batchReadback, valid, sqlEvidence: raw.path,
  note: 'The 208-event O02/O04 file was imported first. The full-file batch records 478 source rows and 270 newly inserted rows after duplicate-device matching.' }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-cemo05-import-full.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, fileName, expectedEvents, previewRows: preview?.summary.rows ?? null,
  confirmation, batchReadback, valid })}\n`)
if (!valid) throw new HarnessError('DATABASE', `Full import readback mismatch: ${JSON.stringify(batchReadback)}.`)

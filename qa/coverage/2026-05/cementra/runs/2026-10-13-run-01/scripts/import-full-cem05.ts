import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type Manifest = { outputs: Record<string, { event_count: number; self_test: { passed: boolean } }> }
type TwoPersonReadback = { database: string; batchReadback: { id: string; status: string; rowCount: number }; eventCounts: { events: number }; pairCounts: { pairs: number } }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 full T-5 import requires tajwal_qa_cem05_202605 on ports 3600/4773.')
}
const runDir = config.runDir
const punchesDir = path.resolve(runDir, '../../punches')
const fileName = 'CEMENTRA-2026-05-SYNTHETIC.xlsx'
const filePath = path.join(punchesDir, fileName)
const twoPersonFile = 'CEMENTRA-2026-05-SYNTHETIC-2p.xlsx'
const deviceSerial = 'CEM05-MAY-SYNTH-01'
const siteName = 'سمنترا — الراجحي'
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as Manifest
const expectedEvents = manifest.outputs[fileName]?.event_count
if (expectedEvents !== 2208 || manifest.outputs[fileName]?.self_test.passed !== true) {
  throw new HarnessError('CONFIGURATION', 'CEM05 full fixture must attest 2208 events and a passing synthetic self-check.')
}
const twoPerson = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-import-2p-cem05.json'), 'utf8')) as TwoPersonReadback
if (twoPerson.database !== config.expectedDb || twoPerson.batchReadback.rowCount !== 94
  || !['completed', 'completed_with_warnings'].includes(twoPerson.batchReadback.status)
  || twoPerson.eventCounts.events !== 94 || twoPerson.pairCounts.pairs !== 47) {
  throw new HarnessError('CONFIGURATION', `Full import is gated until the 94-event two-person import readback passes: ${JSON.stringify(twoPerson)}.`)
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const preflight = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'site', (SELECT s.name_ar FROM device d JOIN site s ON s.id=d.site_id WHERE d.serial=${q(deviceSerial)} AND d.retired_at IS NULL),
    'twoPersonBatch', (SELECT json_build_object('id',ib.id,'status',ib.status,'rowCount',ib.row_count)
      FROM import_batch ib JOIN device d ON d.id=ib.device_id WHERE d.serial=${q(deviceSerial)} AND ib.source_file_name=${q(twoPersonFile)} ORDER BY ib.imported_at DESC LIMIT 1),
    'fullBatchCount', (SELECT count(*)::int FROM import_batch ib JOIN device d ON d.id=ib.device_id
      WHERE d.serial=${q(deviceSerial)} AND ib.source_file_name=${q(fileName)}),
    'deviceEventCount', (SELECT count(*)::int FROM punch_event WHERE device_serial=${q(deviceSerial)}),
    'devicePairCount', (SELECT count(*)::int FROM punch_pair pp JOIN import_batch ib ON ib.id=pp.import_batch_id
      JOIN device d ON d.id=ib.device_id WHERE d.serial=${q(deviceSerial)} AND pp.superseded_by_pair_id IS NULL)
  )::text
`, { name: 'stage2-cem05-t5-full-import-preflight', config }).result.trim()) as {
  database: string; site: string | null; twoPersonBatch: { id: string; status: string; rowCount: number } | null
  fullBatchCount: number; deviceEventCount: number; devicePairCount: number
}
if (preflight.database !== config.expectedDb || preflight.site !== siteName || !preflight.twoPersonBatch
  || preflight.twoPersonBatch.id !== twoPerson.batchReadback.id || preflight.twoPersonBatch.rowCount !== 94
  || !['completed', 'completed_with_warnings'].includes(preflight.twoPersonBatch.status)
  || preflight.fullBatchCount !== 0 || preflight.deviceEventCount !== 94 || preflight.devicePairCount !== 47) {
  throw new HarnessError('CONFIGURATION', `CEM05 full import refused by the exact 2p-first gate: ${JSON.stringify(preflight)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let preview: Awaited<ReturnType<typeof t5.uploadPreview>> | null = null
let confirmation: Awaited<ReturnType<typeof t5.confirmImport>> | null = null
let cleaning: Awaited<ReturnType<typeof t5.readCleaningReport>> | null = null
try {
  const page = await loginAs(context, 'U-140', config)
  preview = await t5.uploadPreview(page, { filePath, deviceSerial, templateName: 'BioTime export' }, {
    config, evidence: 'shot', evidenceKey: 'stage2-t5-cem05-full-preview',
  })
  const accepted = preview.httpStatus >= 200 && preview.httpStatus < 300
    && preview.summary.rows === expectedEvents
    && preview.summary.valid === expectedEvents
    && preview.summary.invalid === 0
    && preview.summary.canConfirm
    && preview.summary.errors.length === 0
  if (!accepted) throw new ProductError('UI_FEEDBACK_MISMATCH', `T-5 CEM05 full-file format check failed: ${JSON.stringify(preview)}`)
  confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'stage2-t5-cem05-full-imported' })
  if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
    throw new ProductError('API_NON_2XX', `T-5 CEM05 full import confirm returned HTTP ${confirmation.httpStatus}.`, { status: confirmation.httpStatus })
  }
  cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: confirmation.batchId }, { config })
} finally {
  await closeContext(context)
  await browser.close()
}

const batchId = confirmation!.batchId!
const batchReadbackRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'id',ib.id,'status',ib.status,'rowCount',ib.row_count,
    'insertedCount',ib.inserted_count,'quarantinedCount',ib.quarantined_count,
    'sourceFileName',ib.source_file_name,'deviceSerial',d.serial,'siteName',s.name_ar,
    'eventRowsInBatch',(SELECT count(*)::int FROM punch_event pe WHERE pe.import_batch_id=ib.id),
    'uniqueDeviceEvents',(SELECT count(*)::int FROM punch_event pe WHERE pe.device_serial=d.serial),
    'activePairs',(SELECT count(*)::int FROM punch_pair pp JOIN import_batch origin ON origin.id=pp.import_batch_id
      WHERE origin.device_id=d.id AND pp.superseded_by_pair_id IS NULL),
    'resolvedEvents',(SELECT count(*)::int FROM punch_event pe WHERE pe.import_batch_id=ib.id AND pe.resolution_status='resolved'),
    'quarantinedEvents',(SELECT count(*)::int FROM punch_event pe WHERE pe.import_batch_id=ib.id AND pe.resolution_status='quarantined'))::text
  FROM import_batch ib JOIN device d ON d.id=ib.device_id JOIN site s ON s.id=d.site_id WHERE ib.id=${q(batchId)}
`, { name: 'stage2-cem05-t5-full-import-readback', config })
const batchReadback = JSON.parse(batchReadbackRaw.result.trim()) as {
  database: string; id: string; status: string; rowCount: number; insertedCount: number; quarantinedCount: number
  sourceFileName: string; deviceSerial: string; siteName: string; eventRowsInBatch: number
  uniqueDeviceEvents: number; activePairs: number; resolvedEvents: number; quarantinedEvents: number
}
if (batchReadback.database !== config.expectedDb || !['completed', 'completed_with_warnings'].includes(batchReadback.status)
  || batchReadback.rowCount !== expectedEvents || batchReadback.sourceFileName !== fileName
  || batchReadback.deviceSerial !== deviceSerial || batchReadback.siteName !== siteName
  || batchReadback.uniqueDeviceEvents !== expectedEvents || batchReadback.activePairs !== 1104) {
  throw new HarnessError('DATABASE', `CEM05 T-5 full import readback mismatch: ${JSON.stringify(batchReadback)}.`)
}
const outcome = {
  database: config.expectedDb, actor: 'U-140 / project_manager / T-5 device import owner', fileName, twoPersonFile,
  expectedEvents, fixtureSelfCheckPassed: true, twoPersonFirstGate: preflight, preview, confirmation, cleaning,
  batchReadback, sqlEvidence: batchReadbackRaw.path,
  note: '94 two-person rows were accepted first. The full-file batch reports its own rows and unique device event total separately; no M61 badge/person exists in the configured world.',
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-import-full-cem05.json'), `${JSON.stringify(outcome, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: outcome.database, fileName, expectedEvents, previewRows: preview?.summary.rows ?? null, confirmation, batchReadback })}\n`)

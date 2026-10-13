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
if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', 'CEMO full T-5 import requires tajwal_qa_cemo_202607 on ports 3590/4763.')
}
const runDir = config.runDir
const punchesDir = path.resolve(runDir, '../../punches')
const fileName = 'CEMENTRA-OTHER-2026-07-SYNTHETIC.xlsx'
const filePath = path.join(punchesDir, fileName)
const twoPersonFile = 'CEMENTRA-OTHER-2026-07-SYNTHETIC-2p.xlsx'
const deviceSerial = 'CEMO-OTHER-SYNTH-01'
const siteName = 'سمنترا — الأقسام الأخرى'
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as Manifest
const expectedEvents = manifest.outputs[fileName]?.event_count
if (expectedEvents !== 650 || manifest.outputs[fileName]?.self_test.passed !== true) {
  throw new HarnessError('CONFIGURATION', 'REF full file must attest 650 events and a passing synthetic self-check.')
}
const twoPerson = JSON.parse(readFileSync(path.join(runDir, 'data/stage3-import-2p.json'), 'utf8')) as {
  database: string; batchReadback: { id: string; rowCount: number; status: string }
}
const c07Gate = JSON.parse(readFileSync(path.join(runDir, 'data/stage3-c07-attribution-gate.json'), 'utf8')) as {
  database: string; classification: string; summary: { totalSegments: number; misattributedSegments: number; unattributedSegments: number }
}
if (twoPerson.database !== config.expectedDb || twoPerson.batchReadback.rowCount !== 158
  || !['completed', 'completed_with_warnings'].includes(twoPerson.batchReadback.status)
  || c07Gate.database !== config.expectedDb || c07Gate.classification !== 'work_code_step1'
  || c07Gate.summary.totalSegments !== 62 || c07Gate.summary.misattributedSegments !== 0 || c07Gate.summary.unattributedSegments !== 0) {
  throw new HarnessError('CONFIGURATION', `Full import remains gated until the C07 contract-attribution probe is understood: ${JSON.stringify({ twoPerson, c07Gate })}.`)
}
const escapedTwoPerson = twoPersonFile.replaceAll("'", "''")
const escapedFull = fileName.replaceAll("'", "''")
const preflightRaw = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'site', (SELECT s.name_ar FROM device d JOIN site s ON s.id=d.site_id WHERE d.serial='${deviceSerial}' AND d.retired_at IS NULL),
    'twoPersonBatch', (SELECT json_build_object('id',ib.id,'status',ib.status,'rowCount',ib.row_count)
      FROM import_batch ib JOIN device d ON d.id=ib.device_id WHERE d.serial='${deviceSerial}' AND ib.source_file_name='${escapedTwoPerson}' ORDER BY ib.imported_at DESC LIMIT 1),
    'fullBatchCount', (SELECT count(*)::int FROM import_batch ib JOIN device d ON d.id=ib.device_id
      WHERE d.serial='${deviceSerial}' AND ib.source_file_name='${escapedFull}'),
    'deviceEventCount', (SELECT count(*)::int FROM punch_event WHERE device_serial='${deviceSerial}'),
    'devicePairCount', (SELECT count(*)::int FROM punch_pair pp JOIN import_batch ib ON ib.id=pp.import_batch_id
      JOIN device d ON d.id=ib.device_id WHERE d.serial='${deviceSerial}' AND pp.superseded_by_pair_id IS NULL)
  )::text
`, { name: 'stage3-cemo-t5-full-import-preflight', config }).result.trim()
const preflight = JSON.parse(preflightRaw) as {
  database: string; site: string; twoPersonBatch: { id: string; status: string; rowCount: number } | null;
  fullBatchCount: number; deviceEventCount: number; devicePairCount: number
}
if (preflight.database !== config.expectedDb || preflight.site !== siteName || !preflight.twoPersonBatch
  || preflight.twoPersonBatch.id !== twoPerson.batchReadback.id || preflight.twoPersonBatch.rowCount !== 158
  || !['completed', 'completed_with_warnings'].includes(preflight.twoPersonBatch.status)
  || preflight.fullBatchCount !== 0 || preflight.deviceEventCount !== 158 || preflight.devicePairCount !== 79) {
  throw new HarnessError('CONFIGURATION', `T-5 full import refused by the required two-person-first gate: ${JSON.stringify(preflight)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let preview: Awaited<ReturnType<typeof t5.uploadPreview>> | null = null
let confirmation: Awaited<ReturnType<typeof t5.confirmImport>> | null = null
let cleaning: Awaited<ReturnType<typeof t5.readCleaningReport>> | null = null
try {
  const page = await loginAs(context, 'U-140', config)
  preview = await t5.uploadPreview(page, { filePath, deviceSerial, templateName: 'BioTime export' }, {
    config, evidence: 'shot', evidenceKey: 'stage3-t5-cemo-full-preview',
  })
  const accepted = preview.httpStatus >= 200 && preview.httpStatus < 300
    && preview.summary.rows === expectedEvents
    && preview.summary.valid === expectedEvents
    && preview.summary.invalid === 0
    && preview.summary.canConfirm
    && preview.summary.errors.length === 0
  if (!accepted) throw new ProductError('UI_FEEDBACK_MISMATCH', `T-5 CEMO full-file preview failed: ${JSON.stringify(preview)}`)
  confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'stage3-t5-cemo-full-imported' })
  if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
    throw new ProductError('API_NON_2XX', `T-5 CEMO full import confirm returned HTTP ${confirmation.httpStatus}.`, { status: confirmation.httpStatus })
  }
  cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: confirmation.batchId }, { config })
} finally {
  await closeContext(context)
  await browser.close()
}

const batchId = confirmation!.batchId!.replaceAll("'", "''")
const batchReadbackRaw = readonlyQuery(`
  SELECT json_build_object('id',ib.id,'status',ib.status,'rowCount',ib.row_count,
    'insertedCount',ib.inserted_count,'quarantinedCount',ib.quarantined_count,
    'sourceFileName',ib.source_file_name,'deviceSerial',d.serial,'siteName',s.name_ar,
    'eventRowsInBatch',(SELECT count(*)::int FROM punch_event pe WHERE pe.import_batch_id=ib.id),
    'uniqueDeviceEvents',(SELECT count(*)::int FROM punch_event pe WHERE pe.device_serial=d.serial),
    'activePairs',(SELECT count(*)::int FROM punch_pair pp JOIN import_batch origin ON origin.id=pp.import_batch_id
      WHERE origin.device_id=d.id AND pp.superseded_by_pair_id IS NULL))::text
  FROM import_batch ib JOIN device d ON d.id=ib.device_id JOIN site s ON s.id=d.site_id WHERE ib.id='${batchId}'
`, { name: 'stage3-cemo-t5-full-import-readback', config }).result.trim()
const batchReadback = JSON.parse(batchReadbackRaw) as {
  id: string; status: string; rowCount: number; insertedCount: number; quarantinedCount: number;
  sourceFileName: string; deviceSerial: string; siteName: string; eventRowsInBatch: number; uniqueDeviceEvents: number; activePairs: number
}
if (!['completed', 'completed_with_warnings'].includes(batchReadback.status)
  || batchReadback.rowCount !== expectedEvents || batchReadback.sourceFileName !== fileName
  || batchReadback.deviceSerial !== deviceSerial || batchReadback.siteName !== siteName
  || batchReadback.uniqueDeviceEvents !== expectedEvents || batchReadback.activePairs < 325) {
  throw new HarnessError('DATABASE', `T-5 CEMO full import readback mismatch: ${JSON.stringify(batchReadback)}.`)
}
const outcome = { database: config.expectedDb, actor: 'U-140/project_manager', fileName, expectedEvents, fixtureSelfCheckPassed: true,
  preflight, preview, confirmation, cleaning, batchReadback,
  note: 'The 158 two-person event rows were imported first; the full-file batch reports its own newly inserted event rows separately from all unique device events.' }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage3-import-full.json'), `${JSON.stringify(outcome, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: outcome.database, fileName, expectedEvents, previewRows: preview?.summary.rows ?? null, confirmation, batchReadback })}\n`)

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== (process.env.JPMC_RUN_DB ?? 'tajwal_qa_jpmc_202607') || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'JPMC full T-5 import requires the guarded working database and 3580/4753 stack.')
}

const runDir = config.runDir
const punchesDir = path.resolve(runDir, '../../punches')
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as {
  outputs: Record<string, { event_count: number; self_test: { passed: boolean } }>
}
const fileName = 'JPMC-SHADEEH-2026-07-SYNTHETIC.xlsx'
const filePath = path.join(punchesDir, fileName)
const expectedEvents = manifest.outputs[fileName]?.event_count
if (expectedEvents !== 1462 || manifest.outputs[fileName]?.self_test.passed !== true) {
  throw new HarnessError('CONFIGURATION', 'REF full synthetic file must attest 1,462 events and a passing synthetic self-check.')
}
const twoPersonFile = 'JPMC-SHADEEH-2026-07-SYNTHETIC-2p.xlsx'
const deviceSerial = 'JPMC-SHADEEH-SYNTH-01'
const twoPersonBatchRaw = readonlyQuery(`
  SELECT json_build_object('id',ib.id,'status',ib.status,'row_count',ib.row_count,
    'inserted_count',ib.inserted_count,'quarantined_count',ib.quarantined_count,
    'source_file_name',ib.source_file_name)
  FROM import_batch ib JOIN device d ON d.id=ib.device_id
  WHERE ib.source_file_name='${twoPersonFile}' AND d.serial='${deviceSerial}'
  ORDER BY ib.imported_at DESC LIMIT 1
`, { name: 'jpmc-t5-two-person-prerequisite', config }).result.trim()
const twoPersonBatch = twoPersonBatchRaw ? JSON.parse(twoPersonBatchRaw) as Record<string, unknown> : null
if (!twoPersonBatch || !['completed', 'completed_with_warnings'].includes(String(twoPersonBatch.status))
  || Number(twoPersonBatch.row_count) !== 122) {
  throw new HarnessError('CONFIGURATION', `JPMC full import requires the completed 122-row 2-person batch first; got ${JSON.stringify(twoPersonBatch)}.`)
}
const existingRaw = readonlyQuery(`
  SELECT json_build_object('id',ib.id,'status',ib.status,'row_count',ib.row_count,
    'inserted_count',ib.inserted_count,'quarantined_count',ib.quarantined_count,
    'source_file_name',ib.source_file_name)
  FROM import_batch ib JOIN device d ON d.id=ib.device_id
  WHERE ib.source_file_name='${fileName}' AND d.serial='${deviceSerial}'
  ORDER BY ib.imported_at DESC LIMIT 1
`, { name: 'jpmc-t5-full-existing-batch', config }).result.trim()

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let preview: Awaited<ReturnType<typeof t5.uploadPreview>> | null = null
let confirmation: Awaited<ReturnType<typeof t5.confirmImport>> | null = null
let cleaning: Awaited<ReturnType<typeof t5.readCleaningReport>> | null = null
let existingBatch: Record<string, unknown> | null = null
let formatAccepted = true
try {
  const page = await loginAs(context, 'U-140', config)
  if (existingRaw) {
    existingBatch = JSON.parse(existingRaw) as Record<string, unknown>
    const id = String(existingBatch.id ?? '')
    if (!id || !['completed', 'completed_with_warnings'].includes(String(existingBatch.status))) {
      throw new HarnessError('DATABASE', `Existing JPMC full import batch is not terminal: ${JSON.stringify(existingBatch)}`)
    }
    confirmation = {
      httpStatus: 200,
      result: 'existing_batch',
      batchId: id,
      batchStatus: String(existingBatch.status),
      sourceFileName: fileName,
      rowCount: Number(existingBatch.row_count),
      insertedCount: Number(existingBatch.inserted_count),
      quarantinedCount: Number(existingBatch.quarantined_count),
      visibleAfterConfirm: true,
    }
    cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: id }, { config })
  } else {
    preview = await t5.uploadPreview(page, { filePath, deviceSerial, templateName: 'BioTime export' }, {
      config, evidence: 'shot', evidenceKey: 'stage1-t5-full-preview',
    })
    formatAccepted = preview.httpStatus >= 200 && preview.httpStatus < 300
      && preview.summary.rows === expectedEvents
      && preview.summary.valid === expectedEvents
      && preview.summary.invalid === 0
      && preview.summary.canConfirm
      && preview.summary.errors.length === 0
    if (!formatAccepted) throw new ProductError('UI_FEEDBACK_MISMATCH', `T-5 JPMC full-file preview failed: ${JSON.stringify(preview)}`)
    confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'stage1-t5-full-imported' })
    if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
      throw new ProductError('API_NON_2XX', `T-5 JPMC full import confirm returned HTTP ${confirmation.httpStatus}.`, { status: confirmation.httpStatus })
    }
    cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: confirmation.batchId }, { config })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const batchId = confirmation?.batchId
const batchRaw = batchId ? readonlyQuery(`
  SELECT json_build_object('id',ib.id,'status',ib.status,'row_count',ib.row_count,
    'inserted_count',ib.inserted_count,'quarantined_count',ib.quarantined_count,
    'source_file_name',ib.source_file_name,'device_serial',d.serial,
    'unique_events_for_device',(SELECT count(*) FROM punch_event pe WHERE pe.device_serial=d.serial))::text
  FROM import_batch ib JOIN device d ON d.id=ib.device_id WHERE ib.id='${batchId}'
`, { name: 'jpmc-t5-full-import-readback', config }).result.trim() : ''
const batchReadback = batchRaw ? JSON.parse(batchRaw) as Record<string, unknown> : null
if (!batchReadback || !['completed', 'completed_with_warnings'].includes(String(batchReadback.status))
  || Number(batchReadback.row_count) !== expectedEvents || String(batchReadback.source_file_name) !== fileName
  || String(batchReadback.device_serial) !== deviceSerial) {
  throw new HarnessError('DATABASE', `T-5 JPMC full import batch read-back mismatch: ${JSON.stringify(batchReadback)}`)
}
const outcome = { fileName, expectedEventRows: expectedEvents, accepted: formatAccepted, preview, confirmation, cleaning, batchReadback, existingBatch, twoPersonBatch }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage1-full-import.json'), `${JSON.stringify(outcome, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS T-5 JPMC full import ${JSON.stringify({ expectedEvents, confirmation, cleaningStatus: cleaning?.status, batchReadback })}\n`)

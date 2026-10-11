import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO T-5 full import requires the guarded working DB and 3560/4733 stack.')
}

const runDir = config.runDir
const manifest = JSON.parse(readFileSync(path.resolve(runDir, '../../punches/manifest.json'), 'utf8')) as {
  outputs: Record<string, { event_count: number; self_test: { passed: boolean } }>
}
const fileName = 'AMCO-2026-07-SYNTHETIC.xlsx'
const filePath = path.resolve(runDir, '../../punches', fileName)
const expectedEvents = manifest.outputs[fileName]?.event_count
if (expectedEvents !== 2530 || manifest.outputs[fileName]?.self_test.passed !== true) {
  throw new Error('REF full synthetic manifest does not attest 2530 events and a passing self-check.')
}
const deviceSerial = 'AMCO-SYNTH-01'
const siteCode = 'AMCO-HK-SITE'
const existingRaw = readonlyQuery(`
  SELECT json_build_object('id',id,'status',status,'row_count',row_count,'inserted_count',inserted_count,
    'quarantined_count',quarantined_count,'source_file_name',source_file_name)
    FROM import_batch
   WHERE source_file_name='${fileName}' AND site_id=(SELECT id FROM site WHERE code='${siteCode}')
   ORDER BY imported_at DESC LIMIT 1
`, { name: 'amco-full-existing-import-batch', config }).result.trim()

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
      throw new Error(`Existing full import batch is not terminal: ${JSON.stringify(existingBatch)}`)
    }
    cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: id }, { config })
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
  } else {
    preview = await t5.uploadPreview(page, { filePath, deviceSerial, templateName: 'BioTime export' }, {
      config, evidence: 'shot', evidenceKey: 'stage2-t5-full-preview',
    })
    formatAccepted = preview.httpStatus >= 200 && preview.httpStatus < 300
      && preview.summary.rows === expectedEvents
      && preview.summary.valid === expectedEvents
      && preview.summary.invalid === 0
      && preview.summary.canConfirm
      && preview.summary.errors.length === 0
    if (formatAccepted) {
      confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'stage2-t5-full-imported' })
      if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
        throw new Error(`T-5 full confirm returned HTTP ${confirmation.httpStatus}.`)
      }
      cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: confirmation.batchId }, { config })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const batchId = confirmation?.batchId
const dbReadback = batchId ? readonlyQuery(`
  SELECT json_build_object('id',id,'status',status,'row_count',row_count,'inserted_count',inserted_count,
    'quarantined_count',quarantined_count,'source_file_name',source_file_name,
    'device_serial',(SELECT serial FROM device WHERE id=import_batch.device_id))
    FROM import_batch WHERE id='${batchId}'
`, { name: 'amco-full-import-readback', config }).result.trim() : ''
const batchReadback = dbReadback ? JSON.parse(dbReadback) as Record<string, unknown> : null
if (formatAccepted && (!batchReadback || batchReadback.status !== 'completed' && batchReadback.status !== 'completed_with_warnings')) {
  throw new Error(`T-5 full batch SQL read-back is missing or non-terminal: ${JSON.stringify(batchReadback)}`)
}

const outcome = { fileName, expectedEventRows: expectedEvents, accepted: formatAccepted, preview, confirmation, cleaning, batchReadback, existingBatch }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/import-full.json'), `${JSON.stringify(outcome, null, 2)}\n`, { mode: 0o600 })
if (!formatAccepted) {
  process.stdout.write(`STOP T-5 path: REF full file rejected ${JSON.stringify(outcome)}\n`)
} else {
  process.stdout.write(`PASS T-5 full import ${JSON.stringify({ expectedEventRows: expectedEvents, confirmation, cleaningStatus: cleaning?.status, batchReadback })}\n`)
}

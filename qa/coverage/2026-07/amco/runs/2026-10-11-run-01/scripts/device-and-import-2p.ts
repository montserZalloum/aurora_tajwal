import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a15, t5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO A-15/T-5 setup requires the guarded working DB and 3560/4733 stack.')
}

const runDir = config.runDir
const manifest = JSON.parse(readFileSync(path.resolve(runDir, '../../punches/manifest.json'), 'utf8')) as {
  outputs: Record<string, { event_count: number; self_test: { passed: boolean } }>
}
const fileName = 'AMCO-2026-07-SYNTHETIC-2p.xlsx'
const filePath = path.resolve(runDir, '../../punches', fileName)
const expectedEvents = manifest.outputs[fileName]?.event_count
if (expectedEvents !== 114 || manifest.outputs[fileName]?.self_test.passed !== true) {
  throw new Error('REF 2-person synthetic manifest does not attest 114 events and a passing self-check.')
}
const deviceSerial = 'AMCO-SYNTH-01'
const siteCode = 'AMCO-HK-SITE'
const siteName = 'AMCO H.K. Housekeeping'
const deviceRaw = readonlyQuery(`
  SELECT json_build_object('id',dv.id,'serial',dv.serial,'name',dv.name,'model',dv.model,'site_code',s.code,
    'badge_source',dv.badge_source,'connection',dv.connection,'retired',dv.retired_at IS NOT NULL)
    FROM device dv JOIN site s ON s.id=dv.site_id
   WHERE dv.serial='${deviceSerial}' AND dv.retired_at IS NULL
   ORDER BY dv.created_at DESC LIMIT 1
`, { name: 'amco-device-existing-2p-import', config }).result.trim()
if (deviceRaw) {
  const device = JSON.parse(deviceRaw) as Record<string, unknown>
  if (device.name !== 'AMCO Synthetic' || device.site_code !== siteCode) {
    throw new Error(`Existing AMCO synthetic device does not match the REF file's device identity: ${JSON.stringify(device)}`)
  }
}

const existingBatchRaw = readonlyQuery(`
  SELECT json_build_object('id',id,'status',status,'row_count',row_count,'inserted_count',inserted_count,
    'quarantined_count',quarantined_count,'device_serial',(SELECT serial FROM device WHERE id=import_batch.device_id))
    FROM import_batch
   WHERE source_file_name='${fileName}' AND site_id=(SELECT id FROM site WHERE code='${siteCode}')
   ORDER BY imported_at DESC LIMIT 1
`, { name: 'amco-2p-existing-import-batch', config }).result.trim()

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let deviceCreated = false
let preview: Awaited<ReturnType<typeof t5.uploadPreview>> | null = null
let confirmation: Awaited<ReturnType<typeof t5.confirmImport>> | null = null
let cleaning: Awaited<ReturnType<typeof t5.readCleaningReport>> | null = null
let formatAccepted = true
let existingBatch: Record<string, unknown> | null = null
try {
  const page = await loginAs(context, 'U-140', config)
  if (!deviceRaw) {
    const created = await a15.createDevice(page, {
      serial: deviceSerial,
      name: 'AMCO Synthetic',
      model: 'BioTime',
      site: siteName,
      location: 'AMCO synthetic fixture for July 2026 import',
    }, { config, evidence: 'shot', evidenceKey: 'stage2-a15-synthetic-device' })
    if (created.status < 200 || created.status >= 300) throw new Error(`A-15 device create returned HTTP ${created.status}.`)
    deviceCreated = true
  }
  const deviceRead = await a15.readDevices(page, { config })
  if (!deviceRead.some((row) => Object.values(row).some((value) => value.includes(deviceSerial)))) {
    throw new Error('A-15 UI read-back did not show the REF device serial.')
  }

  if (existingBatchRaw) {
    existingBatch = JSON.parse(existingBatchRaw) as Record<string, unknown>
    const batchId = String(existingBatch.id ?? '')
    if (!batchId || !['completed', 'completed_with_warnings'].includes(String(existingBatch.status))) {
      throw new Error(`Existing 2-person import batch is not terminal: ${JSON.stringify(existingBatch)}`)
    }
    cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId }, { config })
    confirmation = {
      httpStatus: 200,
      result: 'existing_batch',
      batchId,
      batchStatus: String(existingBatch.status),
      sourceFileName: fileName,
      rowCount: Number(existingBatch.row_count),
      insertedCount: Number(existingBatch.inserted_count),
      quarantinedCount: Number(existingBatch.quarantined_count),
      visibleAfterConfirm: true,
    }
  } else {
    preview = await t5.uploadPreview(page, { filePath, deviceSerial, templateName: 'BioTime export' }, {
      config, evidence: 'shot', evidenceKey: 'stage2-t5-2p-preview',
    })
    const errors = preview.summary.errors
    formatAccepted = preview.httpStatus >= 200 && preview.httpStatus < 300
      && preview.summary.rows === expectedEvents
      && preview.summary.valid === expectedEvents
      && preview.summary.invalid === 0
      && preview.summary.canConfirm
      && errors.length === 0
    if (formatAccepted) {
      confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'stage2-t5-2p-imported' })
      if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
        throw new Error(`T-5 2-person confirm returned HTTP ${confirmation.httpStatus}.`)
      }
      cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: confirmation.batchId }, { config })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const deviceReadbackRaw = readonlyQuery(`
  SELECT json_build_object('id',dv.id,'serial',dv.serial,'name',dv.name,'model',dv.model,'site_code',s.code,
    'badge_source',dv.badge_source,'connection',dv.connection,'retired',dv.retired_at IS NOT NULL)
    FROM device dv JOIN site s ON s.id=dv.site_id
   WHERE dv.serial='${deviceSerial}' AND dv.retired_at IS NULL
   ORDER BY dv.created_at DESC LIMIT 1
`, { name: 'amco-device-a15-readback', config }).result.trim()
if (!deviceReadbackRaw) throw new Error('A-15 SQL read-back did not find the synthetic device.')
const deviceReadback = JSON.parse(deviceReadbackRaw) as Record<string, unknown>
if (deviceReadback.name !== 'AMCO Synthetic' || deviceReadback.site_code !== siteCode) {
  throw new Error(`A-15 SQL read-back mismatch: ${JSON.stringify(deviceReadback)}`)
}

const outcome = {
  device: { createdThisPass: deviceCreated, ...deviceReadback },
  formatCheck: { fileName, expectedEventRows: expectedEvents, accepted: formatAccepted, preview, confirmation, cleaning, existingBatch },
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/import-2p-format-check.json'), `${JSON.stringify(outcome, null, 2)}\n`, { mode: 0o600 })
if (!formatAccepted) {
  process.stdout.write(`STOP T-5 path: REF 2-person format rejected ${JSON.stringify(outcome.formatCheck)}\n`)
} else {
  process.stdout.write(`PASS A-15/T-5 2-person format check ${JSON.stringify({ deviceSerial, expectedEventRows: expectedEvents, import: confirmation, cleaningStatus: cleaning?.status })}\n`)
}

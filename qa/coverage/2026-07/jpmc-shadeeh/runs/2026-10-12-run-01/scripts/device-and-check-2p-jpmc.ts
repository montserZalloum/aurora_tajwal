import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a15, t5 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== (process.env.JPMC_RUN_DB ?? 'tajwal_qa_jpmc_202607') || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'JPMC device setup requires the guarded working database and 3580/4753 stack.')
}

const runDir = config.runDir
const punchesDir = path.resolve(runDir, '../../punches')
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as {
  outputs: Record<string, { event_count: number; self_test: { passed: boolean } }>
}
const twoPersonFile = 'JPMC-SHADEEH-2026-07-SYNTHETIC-2p.xlsx'
const twoPersonPath = path.join(punchesDir, twoPersonFile)
const expectedEvents = manifest.outputs[twoPersonFile]?.event_count
if (expectedEvents !== 122 || manifest.outputs[twoPersonFile]?.self_test.passed !== true) {
  throw new HarnessError('CONFIGURATION', 'REF 2-person file must attest 122 events and a passing synthetic self-check.')
}
const deviceSerial = 'JPMC-SHADEEH-SYNTH-01'
const deviceName = 'JPMC Shadeeh Synthetic'
const siteName = 'الأبيض'
const existingBatchRaw = readonlyQuery(`
  SELECT json_build_object('id',ib.id,'status',ib.status,'row_count',ib.row_count,
    'inserted_count',ib.inserted_count,'quarantined_count',ib.quarantined_count,
    'source_file_name',ib.source_file_name)
  FROM import_batch ib JOIN device d ON d.id=ib.device_id
  WHERE ib.source_file_name='${twoPersonFile}' AND d.serial='${deviceSerial}'
  ORDER BY ib.imported_at DESC LIMIT 1
`, { name: 'jpmc-t5-two-person-existing-batch', config }).result.trim()
const existingBatch = existingBatchRaw ? JSON.parse(existingBatchRaw) as Record<string, unknown> : null
const existingRaw = readonlyQuery(`
  SELECT json_build_object('id',dv.id,'serial',dv.serial,'name',dv.name,'model',dv.model,
    'site_name',s.name_ar,'badge_source',dv.badge_source,'connection',dv.connection,'retired',dv.retired_at IS NOT NULL)
  FROM device dv JOIN site s ON s.id=dv.site_id
  WHERE dv.serial='${deviceSerial}' AND dv.retired_at IS NULL ORDER BY dv.created_at DESC LIMIT 1
`, { name: 'tadamon-a15-existing-device', config }).result.trim()

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let createdThisPass = false
let preview: Awaited<ReturnType<typeof t5.uploadPreview>> | null = null
let confirmation: Awaited<ReturnType<typeof t5.confirmImport>> | null = null
let cleaning: Awaited<ReturnType<typeof t5.readCleaningReport>> | null = null
let deviceListReadback: Awaited<ReturnType<typeof a15.readDevices>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  if (!existingRaw) {
    const result = await a15.createDevice(page, {
      serial: deviceSerial,
      name: deviceName,
      model: 'BioTime',
      site: siteName,
      location: 'Synthetic shared source for both sites; anchor record at الأبيض',
    }, { config, evidence: 'shot', evidenceKey: 'stage1-a15-tadamon-device-created' })
    if (result.status < 200 || result.status >= 300) throw new HarnessError('API_NON_2XX', `A-15 device create returned HTTP ${result.status}.`)
    createdThisPass = true
  }
  deviceListReadback = await a15.readDevices(page, { config })
  if (!deviceListReadback.some(row => Object.values(row).some(value => value.includes(deviceSerial)))) {
    throw new HarnessError('UI_FEEDBACK_MISMATCH', 'A-15 UI read-back did not show the Tadamon device serial.')
  }
  if (existingBatch) {
    if (!['completed', 'completed_with_warnings'].includes(String(existingBatch.status))
      || Number(existingBatch.row_count) !== expectedEvents) {
      throw new HarnessError('DATABASE', `Existing JPMC 2-person batch is not complete or has the wrong row count: ${JSON.stringify(existingBatch)}`)
    }
    confirmation = {
      httpStatus: 200, result: 'existing_batch', batchId: String(existingBatch.id),
      batchStatus: String(existingBatch.status), sourceFileName: twoPersonFile,
      rowCount: Number(existingBatch.row_count), insertedCount: Number(existingBatch.inserted_count),
      quarantinedCount: Number(existingBatch.quarantined_count), visibleAfterConfirm: true,
    }
    cleaning = await t5.readCleaningReport(page, { sourceFileName: twoPersonFile, batchId: String(existingBatch.id) }, { config })
  } else {
    preview = await t5.uploadPreview(page, { filePath: twoPersonPath, deviceSerial, templateName: 'BioTime export' }, {
      config, evidence: 'shot', evidenceKey: 'stage1-t5-two-person-format-check',
    })
    const accepted = preview.httpStatus >= 200 && preview.httpStatus < 300
      && preview.summary.rows === expectedEvents
      && preview.summary.valid === expectedEvents
      && preview.summary.invalid === 0
      && preview.summary.canConfirm
      && preview.summary.errors.length === 0
    if (!accepted) throw new ProductError('UI_FEEDBACK_MISMATCH', `T-5 2-person format check failed: ${JSON.stringify(preview)}`)
    confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'stage1-t5-two-person-imported' })
    if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
      throw new ProductError('API_NON_2XX', `T-5 2-person import confirm returned HTTP ${confirmation.httpStatus}.`, { status: confirmation.httpStatus })
    }
    cleaning = await t5.readCleaningReport(page, { sourceFileName: twoPersonFile, batchId: confirmation.batchId }, { config })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const deviceReadbackRaw = readonlyQuery(`
  SELECT json_build_object('id',dv.id,'serial',dv.serial,'name',dv.name,'model',dv.model,
    'site_id',dv.site_id,'site_name',s.name_ar,'badge_source',dv.badge_source,
    'connection',dv.connection,'retired',dv.retired_at IS NOT NULL)::text
  FROM device dv JOIN site s ON s.id=dv.site_id
  WHERE dv.serial='${deviceSerial}' AND dv.retired_at IS NULL ORDER BY dv.created_at DESC LIMIT 1
`, { name: 'tadamon-a15-device-readback', config }).result.trim()
const deviceReadback = deviceReadbackRaw ? JSON.parse(deviceReadbackRaw) as Record<string, unknown> : null
if (!deviceReadback || deviceReadback.name !== deviceName || deviceReadback.site_name !== siteName) {
  throw new HarnessError('DATABASE', `JPMC device SQL read-back mismatch: ${JSON.stringify(deviceReadback)}`)
}
const formatAccepted = preview
  ? preview.httpStatus >= 200 && preview.httpStatus < 300 && preview.summary.rows === expectedEvents
    && preview.summary.valid === expectedEvents && preview.summary.invalid === 0
    && preview.summary.canConfirm && preview.summary.errors.length === 0
  : Number(existingBatch?.row_count) === expectedEvents
const batchRaw = confirmation?.batchId ? readonlyQuery(`
  SELECT json_build_object('id',ib.id,'status',ib.status,'row_count',ib.row_count,
    'inserted_count',ib.inserted_count,'quarantined_count',ib.quarantined_count,
    'source_file_name',ib.source_file_name,'device_serial',d.serial)::text
  FROM import_batch ib JOIN device d ON d.id=ib.device_id WHERE ib.id='${confirmation.batchId}'
`, { name: 'jpmc-t5-two-person-import-readback', config }).result.trim() : ''
const batchReadback = batchRaw ? JSON.parse(batchRaw) as Record<string, unknown> : null
if (!batchReadback || !['completed', 'completed_with_warnings'].includes(String(batchReadback.status))
  || Number(batchReadback.row_count) !== expectedEvents || String(batchReadback.source_file_name) !== twoPersonFile) {
  throw new HarnessError('DATABASE', `T-5 JPMC 2-person batch read-back mismatch: ${JSON.stringify(batchReadback)}`)
}

const outcome = {
  device: { createdThisPass, readback: deviceReadback, uiRowCount: deviceListReadback.length },
  formatCheck: { fileName: twoPersonFile, expectedEventRows: expectedEvents, accepted: formatAccepted, preview, confirmation, cleaning, batchReadback, existingBatch, committed: true },
  badgeManifestCount: Object.keys((manifest as { alias_to_synthetic_badge?: Record<string, string> }).alias_to_synthetic_badge ?? {}).length,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage1-device-and-two-person-format-check.json'), `${JSON.stringify(outcome, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS A-15/T-5 JPMC device and 2-person format check ${JSON.stringify({ deviceSerial, expectedEvents, previewId: preview?.previewId ?? null, confirmation, cleaningStatus: cleaning?.status, batchReadback })}\n`)

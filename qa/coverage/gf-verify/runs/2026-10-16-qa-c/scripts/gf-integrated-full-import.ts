import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { t5 } from '../../../../../../tools/e2e/actions/index.js'

type JsonRecord = Record<string, any>
const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gfvc_code'
const fileName = 'CEMENTRA-OTHER-2026-07-SYNTHETIC.xlsx'
const twoPersonFile = 'CEMENTRA-OTHER-2026-07-SYNTHETIC-2p.xlsx'
const deviceSerial = 'CEMO-OTHER-SYNTH-01'
const siteName = 'سمنترا — الأقسام الأخرى'
const punchesDir = path.resolve(config.runDir, '../../../2026-07/cementra-other/punches')
const filePath = path.join(punchesDir, fileName)
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as {
  outputs: Record<string, { event_count: number; self_test: { passed: boolean } }>
}
const expectedEvents = manifest.outputs[fileName]?.event_count
const twoPerson = JSON.parse(readFileSync(path.join(config.runDir, 'data/g62-july-two-person-import.json'), 'utf8')) as {
  confirmation: { batchId: string; rowCount: number; batchStatus: string }
}
const correction = JSON.parse(readFileSync(path.join(config.runDir, 'data/g62-e3-work-code-correction.json'), 'utf8')) as {
  database: string; readback: { c07Segments: number; c07Unattributed: number; c07WrongOrAmbiguousMatch: number }
}
if (config.expectedDb !== database || config.apiPort !== 3743 || config.appPort !== 4943
  || expectedEvents !== 650 || manifest.outputs[fileName]?.self_test.passed !== true
  || correction.database !== database || correction.readback.c07Segments !== 62
  || correction.readback.c07Unattributed !== 0 || correction.readback.c07WrongOrAmbiguousMatch !== 0) {
  throw new HarnessError('CONFIGURATION', 'Full CEMO import requires the corrected 158-event-first July world and its checked 650-event fixture.')
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const jsonQuery = (sql: string, name: string) => JSON.parse(readonlyQuery(sql, { name, config }).result.trim()) as JsonRecord
const save = (value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/gf-integrated-full-import.json'), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

const preflight = jsonQuery(`SELECT json_build_object(
  'database',current_database(),
  'site',(SELECT s.name_ar FROM device d JOIN site s ON s.id=d.site_id WHERE d.serial=${quote(deviceSerial)} AND d.retired_at IS NULL),
  'twoPersonBatch',(SELECT json_build_object('id',ib.id,'status',ib.status,'rowCount',ib.row_count) FROM import_batch ib
    JOIN device d ON d.id=ib.device_id WHERE d.serial=${quote(deviceSerial)} AND ib.source_file_name=${quote(twoPersonFile)} ORDER BY ib.imported_at DESC LIMIT 1),
  'fullBatchCount',(SELECT count(*) FROM import_batch ib JOIN device d ON d.id=ib.device_id WHERE d.serial=${quote(deviceSerial)} AND ib.source_file_name=${quote(fileName)}),
  'uniqueEvents',(SELECT count(*) FROM punch_event WHERE device_serial=${quote(deviceSerial)}),
  'activePairs',(SELECT count(*) FROM punch_pair pp JOIN import_batch ib ON ib.id=pp.import_batch_id JOIN device d ON d.id=ib.device_id WHERE d.serial=${quote(deviceSerial)} AND pp.superseded_by_pair_id IS NULL),
  'c07Codes',(SELECT json_object_agg(ec.device_work_code,rows) FROM (SELECT ec.device_work_code,count(*) rows FROM employment_contract ec JOIN person p ON p.id=ec.person_id WHERE p.master_job_number='90006' GROUP BY ec.device_work_code) ec)
)::text`, 'gf-integrated-import-preflight')
if (preflight.database !== database || preflight.site !== siteName || Number(preflight.fullBatchCount) > 1
  || (Number(preflight.fullBatchCount) === 0 && (Number(preflight.uniqueEvents) !== 158 || Number(preflight.activePairs) !== 79))
  || (Number(preflight.fullBatchCount) === 1 && (Number(preflight.uniqueEvents) !== 650 || Number(preflight.activePairs) !== 325))
  || preflight.twoPersonBatch?.id !== twoPerson.confirmation.batchId
  || Number(preflight.twoPersonBatch?.rowCount) !== 158
  || preflight.c07Codes?.['CEMO-P'] !== 1 || preflight.c07Codes?.['CEMO-S'] !== 1) {
  throw new HarnessError('DATABASE', `Full import preflight differs from the two-person-first G-62 world: ${JSON.stringify(preflight)}`)
}

let preview: Awaited<ReturnType<typeof t5.uploadPreview>>
let confirmation: Awaited<ReturnType<typeof t5.confirmImport>>
let cleaning: Awaited<ReturnType<typeof t5.readCleaningReport>>
let uiInvocation = 'completed-now'
if (Number(preflight.fullBatchCount) === 1) {
  const prior = JSON.parse(readFileSync(path.join(config.runDir, 'data/gf-integrated-full-import.json'), 'utf8')) as {
    preview: typeof preview; confirmation: typeof confirmation; cleaning: typeof cleaning
  }
  if (!prior.confirmation?.batchId) throw new HarnessError('CONFIGURATION', 'Existing full batch needs its recorded T-5 UI result to safely continue.')
  preview = prior.preview
  confirmation = prior.confirmation
  cleaning = prior.cleaning
  uiInvocation = 'resumed-from-recorded-UI-result'
} else {
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-140' })
  try {
    const page = await loginAs(context, 'U-140', config)
    preview = await t5.uploadPreview(page, { filePath, deviceSerial, templateName: 'BioTime export' }, {
      config, evidence: 'shot', evidenceKey: 'integrated-t5-full-preview',
    })
    if (preview.httpStatus < 200 || preview.httpStatus >= 300 || preview.summary.rows !== expectedEvents
      || preview.summary.valid !== expectedEvents || preview.summary.invalid !== 0 || !preview.summary.canConfirm
      || preview.summary.errors.length !== 0) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', `Full July T-5 preview differed from the checked fixture: ${JSON.stringify(preview)}`)
    }
    confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'integrated-t5-full-imported' })
    if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
      throw new ProductError('API_NON_2XX', `Full July T-5 confirm returned HTTP ${confirmation.httpStatus}.`, { status: confirmation.httpStatus })
    }
    cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: confirmation.batchId }, { config })
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

const batchId = confirmation!.batchId!
const readback = jsonQuery(`SELECT json_build_object(
  'database',current_database(),'batchId',ib.id,'batchStatus',ib.status,'rowCount',ib.row_count,
  'insertedCount',ib.inserted_count,'quarantinedCount',ib.quarantined_count,'sourceFileName',ib.source_file_name,
  'eventRowsInFullBatch',(SELECT count(*) FROM punch_event WHERE import_batch_id=ib.id),
  'uniqueDeviceEvents',(SELECT count(*) FROM punch_event WHERE device_serial=${quote(deviceSerial)}),
  'activePairs',(SELECT count(*) FROM punch_pair pp JOIN import_batch origin ON origin.id=pp.import_batch_id WHERE origin.device_id=ib.device_id AND pp.superseded_by_pair_id IS NULL),
  'c07Segments',(SELECT count(*) FROM punch_pair pp JOIN import_batch origin ON origin.id=pp.import_batch_id JOIN device dev ON dev.id=origin.device_id JOIN person p ON p.id=pp.person_id WHERE dev.serial=${quote(deviceSerial)} AND pp.superseded_by_pair_id IS NULL AND p.master_job_number='90006'),
  'c07Unattributed',(SELECT count(*) FROM punch_pair pp JOIN import_batch origin ON origin.id=pp.import_batch_id JOIN device dev ON dev.id=origin.device_id JOIN person p ON p.id=pp.person_id WHERE dev.serial=${quote(deviceSerial)} AND pp.superseded_by_pair_id IS NULL AND p.master_job_number='90006' AND pp.employment_contract_id IS NULL)
)::text FROM import_batch ib WHERE ib.id=${quote(batchId)}`, 'gf-integrated-import-readback')
const outcome = { database, actor: 'U-140 / project manager', sourceFile: fileName, expectedEvents,
  independentFixtureSelfTest: true, preflight, uiInvocation, preview, confirmation, cleaning, readback,
  note: 'The import batch contains 650 source events; 158 were already present from the two-person work-code gate, so insertedCount is reported separately from the 650 unique-device-event total.' }
save(outcome)
if (readback.database !== database || !['completed', 'completed_with_warnings'].includes(readback.batchStatus)
  || Number(readback.rowCount) !== expectedEvents || Number(readback.uniqueDeviceEvents) !== expectedEvents
  || Number(readback.activePairs) < 325 || Number(readback.c07Segments) !== 62 || Number(readback.c07Unattributed) !== 0) {
  throw new HarnessError('DATABASE', `Full July import readback differs from the fixture or G-62 attribution gate: ${JSON.stringify(readback)}`)
}
process.stdout.write(`PASS integrated full import ${JSON.stringify({ batchId, batchStatus: readback.batchStatus,
  sourceRows: readback.rowCount, inserted: readback.insertedCount, uniqueEvents: readback.uniqueDeviceEvents,
  activePairs: readback.activePairs, c07Segments: readback.c07Segments, c07Unattributed: readback.c07Unattributed })}\n`)

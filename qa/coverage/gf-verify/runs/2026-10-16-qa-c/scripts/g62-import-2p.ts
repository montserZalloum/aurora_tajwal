import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { t5 } from '../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gfvc_code'
const fileName = 'CEMENTRA-OTHER-2026-07-SYNTHETIC-2p.xlsx'
const deviceSerial = 'CEMO-OTHER-SYNTH-01'
const siteName = 'سمنترا — الأقسام الأخرى'
const punchesDir = path.resolve(config.runDir, '../../../2026-07/cementra-other/punches')
const filePath = path.join(punchesDir, fileName)
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as {
  outputs: Record<string, { event_count: number; self_test: { passed: boolean } }>
}
const expectedEvents = manifest.outputs[fileName]?.event_count
if (config.expectedDb !== database || config.apiPort !== 3743 || config.appPort !== 4943
  || expectedEvents !== 158 || manifest.outputs[fileName]?.self_test.passed !== true) {
  throw new HarnessError('CONFIGURATION', 'G-62 July import requires the clean CEMO raw world, its guarded stack, and the 158-event checked fixture.')
}
const queryJson = (sql: string, name: string) => JSON.parse(readonlyQuery(sql, { name, config }).result.trim()) as Record<string, any>
const save = (name: string, value: unknown) => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data', name), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
}

const before = queryJson(`SELECT json_build_object(
  'database',current_database(),
  'contractCount',(SELECT count(*) FROM employment_contract),
  'missingCodeCount',(SELECT count(*) FROM employment_contract WHERE device_work_code IS NULL),
  'priorEvents',(SELECT count(*) FROM punch_event WHERE device_serial='${deviceSerial}'),
  'priorBatch',EXISTS(SELECT 1 FROM import_batch WHERE source_file_name='${fileName}'),
  'activeDeviceCount',(SELECT count(*) FROM device WHERE serial='${deviceSerial}' AND retired_at IS NULL),
  'site',(SELECT s.name_ar FROM device d JOIN site s ON s.id=d.site_id WHERE d.serial='${deviceSerial}' AND d.retired_at IS NULL LIMIT 1)
)::text`, 'g62-cemo-july-import-preflight')
if (before.database !== database || before.contractCount !== 19 || before.missingCodeCount !== 19
  || before.priorEvents !== 0 || before.priorBatch || before.activeDeviceCount !== 1 || before.site !== siteName) {
  throw new HarnessError('DATABASE', `G-62 July clean-world preflight differs: ${JSON.stringify(before)}`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let preview: Awaited<ReturnType<typeof t5.uploadPreview>>
let confirmation: Awaited<ReturnType<typeof t5.confirmImport>>
let cleaning: Awaited<ReturnType<typeof t5.readCleaningReport>>
try {
  const page = await loginAs(context, 'U-140', config)
  preview = await t5.uploadPreview(page, { filePath, deviceSerial, templateName: 'BioTime export' }, {
    config, evidence: 'shot', evidenceKey: 'g62-t5-july-two-person-preview',
  })
  if (preview.httpStatus < 200 || preview.httpStatus >= 300 || preview.summary.rows !== expectedEvents
    || preview.summary.valid !== expectedEvents || preview.summary.invalid !== 0 || !preview.summary.canConfirm
    || preview.summary.errors.length !== 0) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', `G-62 July T-5 preview differs from the manifest: ${JSON.stringify(preview)}`)
  }
  confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'g62-t5-july-two-person-imported' })
  if (confirmation.httpStatus < 200 || confirmation.httpStatus >= 300 || !confirmation.batchId) {
    throw new ProductError('API_NON_2XX', `G-62 July T-5 confirm returned HTTP ${confirmation.httpStatus}.`, { status: confirmation.httpStatus })
  }
  cleaning = await t5.readCleaningReport(page, { sourceFileName: fileName, batchId: confirmation.batchId }, { config })
} finally {
  await closeContext(context)
  await browser.close()
}

const batchId = confirmation!.batchId!.replaceAll("'", "''")
const readback = queryJson(`SELECT json_build_object(
  'database',current_database(),'batchId',ib.id,'batchStatus',ib.status,'sourceFileName',ib.source_file_name,
  'rowCount',ib.row_count,'insertedCount',ib.inserted_count,'quarantinedCount',ib.quarantined_count,
  'deviceEvents',(SELECT count(*) FROM punch_event pe WHERE pe.import_batch_id=ib.id),
  'activePairs',(SELECT count(*) FROM punch_pair pp WHERE pp.import_batch_id=ib.id AND pp.superseded_by_pair_id IS NULL),
  'c07Pairs',(SELECT count(*) FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE pp.import_batch_id=ib.id AND p.master_job_number='90006'),
  'c07UnattributedPairs',(SELECT count(*) FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE pp.import_batch_id=ib.id AND p.master_job_number='90006' AND pp.employment_contract_id IS NULL),
  'c07AmbiguousQueue',(SELECT count(*) FROM review_queue_item qi JOIN person p ON p.id=qi.person_id WHERE p.master_job_number='90006' AND qi.period='2026-07' AND qi.kind='attribution_ambiguous' AND qi.status<>'resolved')
)::text FROM import_batch ib WHERE ib.id='${batchId}'`, 'g62-cemo-july-import-readback')
if (readback.database !== database || readback.batchStatus !== 'completed' || readback.sourceFileName !== fileName
  || Number(readback.rowCount) !== expectedEvents || Number(readback.deviceEvents) !== expectedEvents
  || Number(readback.activePairs) !== 79 || Number(readback.c07Pairs) !== 62) {
  throw new HarnessError('DATABASE', `G-62 July two-person import readback differs: ${JSON.stringify(readback)}`)
}
const result = { database, actor: 'U-140 / project manager', fileName, expectedEvents,
  independentFixtureCheck: { events: 158, aliases: 14, fixtureSelfCheckPassed: true },
  preflight: before, preview, confirmation, cleaning, readback, result: 'PASS' }
save('g62-july-two-person-import.json', result)
process.stdout.write(`PASS G-62 July two-person T-5 import ${JSON.stringify({ batchStatus: readback.batchStatus,
  events: readback.deviceEvents, pairs: readback.activePairs, c07Pairs: readback.c07Pairs, c07Unattributed: readback.c07UnattributedPairs })}\n`)

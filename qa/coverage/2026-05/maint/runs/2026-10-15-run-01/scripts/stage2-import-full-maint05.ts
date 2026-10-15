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
if (config.expectedDb !== 'tajwal_qa_maint05_202605' || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 full T-5 import requires the guarded world DB and API/app ports 3640/4813.')
}
const runDir = config.runDir
const punchesDir = path.resolve(runDir, '../../punches')
const fileName = 'MAINT-2026-05-SYNTHETIC.xlsx'
const twoPersonFile = 'MAINT-2026-05-SYNTHETIC-2p.xlsx'
const filePath = path.join(punchesDir, fileName)
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world2.json'), 'utf8')) as {
  scope: { site: { nameAr: string } }; deviceAndBadges: { device: { serial: string } }
  persons: Array<{ id: string; alias: string }>; contracts: Array<{ id: string; alias: string }>
}
const manifest = JSON.parse(readFileSync(path.join(punchesDir, 'manifest.json'), 'utf8')) as {
  outputs: Record<string, { event_count: number; self_test: { passed: boolean } }>
}
const expectedEvents = manifest.outputs[fileName]?.event_count
const twoPerson = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-import-2p.json'), 'utf8')) as {
  database: string; gate: { status: string; batchReadback: { id: string; status: string; rowCount: number }; eventCounts: { events: number }; pairCounts: { pairs: number } }
}
if (expectedEvents !== 1904 || manifest.outputs[fileName]?.self_test.passed !== true
  || twoPerson.database !== config.expectedDb || twoPerson.gate.status !== 'PASS'
  || twoPerson.gate.batchReadback.rowCount !== 94 || twoPerson.gate.eventCounts.events !== 94 || twoPerson.gate.pairCounts.pairs !== 47) {
  throw new HarnessError('CONFIGURATION', `Full import is gated until the 94-event N01/N25 readback passes: ${JSON.stringify({ expectedEvents, gate: twoPerson.gate?.status })}.`)
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const serial = world.deviceAndBadges.device.serial
const siteName = world.scope.site.nameAr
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
`, { name: 'stage2-maint05-t5-full-import-preflight', config }).result.trim()) as Record<string, any>
if (preflight.database !== config.expectedDb || preflight.site !== siteName || preflight.fullBatchCount !== 0
  || preflight.deviceEvents !== 94 || preflight.activePairs !== 47 || preflight.twoPersonBatch?.id !== twoPerson.gate.batchReadback.id
  || preflight.twoPersonBatch?.rowCount !== 94 || !['completed', 'completed_with_warnings'].includes(preflight.twoPersonBatch.status)) {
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
    config, evidence: 'shot', evidenceKey: 'stage2-t5-maint05-full-preview',
  })
  if (preview.httpStatus < 200 || preview.httpStatus >= 300 || preview.summary.rows !== expectedEvents
    || preview.summary.valid !== expectedEvents || preview.summary.invalid !== 0 || !preview.summary.canConfirm || preview.summary.errors.length) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', `T-5 full-file preview differs from the REF fixture: ${JSON.stringify(preview)}`)
  }
  confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'stage2-t5-maint05-full-imported' })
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
      WHERE origin.device_id=d.id AND pp.superseded_by_pair_id IS NULL),
    'n13May2Pair',(SELECT json_build_object('pairId',pp.id,'alias',p.master_job_number,'entryDate',pp.entry_date::text,
      'inAt',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),
      'outAt',to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI:SS'),'durationSeconds',pp.duration_seconds,
      'crossesMidnight',pp.crosses_midnight,'contractId',pp.employment_contract_id,'heldByItemId',pp.held_by_item_id,
      'badge',pin.raw_badge,'resolutionStatus',pin.resolution_status)
      FROM punch_pair pp JOIN person p ON p.id=pp.person_id JOIN punch_event pin ON pin.id=pp.in_event_id AND pin.punched_at=pp.in_event_punched_at
      WHERE p.id=${q(world.persons.find(person => person.alias === 'N13')!.id)} AND pp.entry_date=DATE '2026-05-02'
        AND pp.duration_seconds=86400 AND pp.superseded_by_pair_id IS NULL ORDER BY pp.in_at LIMIT 1))::text
  FROM import_batch ib JOIN device d ON d.id=ib.device_id JOIN site s ON s.id=d.site_id WHERE ib.id=${q(confirmation!.batchId!)}
`, { name: 'stage2-maint05-t5-full-import-readback', config })
const batchReadback = JSON.parse(raw.result.trim()) as Record<string, any>
const n13 = world.contracts.find(contract => contract.alias === 'N13')
const n13Pair = batchReadback.n13May2Pair
const valid = batchReadback.database === config.expectedDb && ['completed', 'completed_with_warnings'].includes(batchReadback.status)
  && batchReadback.rowCount === 1904 && batchReadback.insertedCount === 1810 && batchReadback.quarantinedCount === 0
  && batchReadback.sourceFileName === fileName && batchReadback.deviceSerial === serial && batchReadback.siteName === siteName
  && batchReadback.eventRowsInBatch === 1810 && batchReadback.uniqueDeviceEvents === 1904 && batchReadback.activePairs === 952
  && n13?.id === n13Pair?.contractId && n13Pair?.entryDate === '2026-05-02' && n13Pair?.inAt === '2026-05-02 08:00:00'
  && n13Pair?.outAt === '2026-05-03 08:00:00' && n13Pair?.durationSeconds === 86400 && n13Pair?.crossesMidnight === true
  && n13Pair?.badge === 'MNT-N13' && n13Pair?.resolutionStatus === 'resolved' && n13Pair?.heldByItemId === null
const report = { database: config.expectedDb, actor: 'U-140 / project_manager / T-5 import owner', fileName, twoPersonFile,
  expectedEvents, fixtureSelfCheckPassed: true, twoPersonGate: twoPerson.gate.status, preflight, preview, confirmation, cleaning,
  batchReadback, n13May2Pair: n13Pair, valid,
  note: 'The 94-event N01/N25 file was imported first. The full file records 1,904 source rows and 1,810 newly inserted events after duplicate-device matching; the existing two-person events were matched as duplicates.' }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-maint05-import-full.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, fileName, expectedEvents, previewRows: preview?.summary.rows ?? null,
  confirmation, batchReadback, valid })}\n`)
if (!valid) throw new HarnessError('DATABASE', `Full import readback mismatch: ${JSON.stringify(batchReadback)}.`)

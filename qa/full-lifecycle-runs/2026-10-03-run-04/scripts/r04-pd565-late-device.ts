import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { t5 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('PD-565 runner refuses a non-R04 database.')
const actor = 'U-140'
const serial = 'QA-PHX-R04-D1'
const sourceFileName = 'R04-QA-PD565-LATE-DEVICE-E01-2026-07-30.xlsx'
const filePath = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r04/R04-QA-PD565-LATE-DEVICE-E01-2026-07-30.xlsx'
const daySql = `DATE '2026-07-30'`
const preflightSql = `SELECT json_build_object(
  'database', current_database(),
  'person', (SELECT json_build_object('jobNumber', master_job_number, 'alias', substring(name_ar from '(QA-E0[1-4])')) FROM person WHERE master_job_number='88161'),
  'period', (SELECT json_build_object('department', d.code, 'yearMonth', ap.year_month, 'status', ap.status)
    FROM accounting_period ap JOIN department d ON d.id=ap.department_id
    WHERE ap.year_month='2026-07' AND d.code='QA-PHX-R04-D1'),
  'existingAttendanceRecords', (SELECT count(*) FROM attendance_record ar JOIN person p ON p.id=ar.person_id
    WHERE p.master_job_number='88161' AND ar.entry_date=${daySql}),
  'existingDeviceEvents', (SELECT count(*) FROM punch_event pe
    WHERE pe.device_serial='${serial}' AND pe.raw_badge='R04-9401'
      AND (pe.punched_at AT TIME ZONE 'Asia/Amman')::date=${daySql})
)`
const postreadbackSql = `SELECT json_build_object(
  'database', current_database(),
  'period', (SELECT json_build_object('department', d.code, 'yearMonth', ap.year_month, 'status', ap.status)
    FROM accounting_period ap JOIN department d ON d.id=ap.department_id
    WHERE ap.year_month='2026-07' AND d.code='QA-PHX-R04-D1'),
  'batch', (SELECT json_build_object('id', b.id, 'sourceFileName', b.source_file_name, 'status', b.status,
      'rowCount', b.row_count, 'insertedCount', b.inserted_count, 'quarantinedCount', b.quarantined_count, 'warnings', b.warnings)
    FROM import_batch b WHERE b.id='${'${batchId}'}'),
  'events', (SELECT COALESCE(json_agg(json_build_object('eventId', pe.id, 'sourceRow', pe.source_row_no,
      'badge', pe.raw_badge, 'localAt', to_char(pe.punched_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI'),
      'state', pe.punch_state, 'personJobNumber', p.master_job_number, 'cleaningState', pe.cleaning_state,
      'resolutionStatus', pe.resolution_status) ORDER BY pe.source_row_no), '[]'::json)
    FROM punch_event pe LEFT JOIN person p ON p.id=pe.person_id WHERE pe.import_batch_id='${'${batchId}'}'),
  'pairs', (SELECT COALESCE(json_agg(json_build_object('pairId', pp.id, 'entryDate', pp.entry_date,
      'inAt', to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI'),
      'outAt', to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI'),
      'personJobNumber', p.master_job_number, 'employmentContractId', pp.employment_contract_id,
      'origin', pp.origin, 'heldByItemId', pp.held_by_item_id), '[]'::json)
    FROM punch_pair pp LEFT JOIN person p ON p.id=pp.person_id WHERE pp.import_batch_id='${'${batchId}'}'),
  'attendanceRecordsOnDate', (SELECT count(*) FROM attendance_record ar JOIN person p ON p.id=ar.person_id
    WHERE p.master_job_number='88161' AND ar.entry_date=${daySql})
)`

const preflightRaw = readonlyQuery(preflightSql, { name: 'r04-pd565-late-device-preflight', config }).result.trim()
if (!preflightRaw) throw new Error('PD-565 preflight SQL read-back was empty.')
const preflight = JSON.parse(preflightRaw) as { database: string; person: { jobNumber: string; alias: string }; period: { status: string }; existingAttendanceRecords: number; existingDeviceEvents: number }
if (preflight.database !== config.expectedDb || preflight.person?.alias !== 'QA-E01' || preflight.period?.status !== 'closed'
  || preflight.existingAttendanceRecords !== 0 || preflight.existingDeviceEvents !== 0) {
  throw new Error(`PD-565 preflight did not prove a closed, empty test day: ${preflightRaw}`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const preview = await t5.uploadPreview(page, { filePath, deviceSerial: serial, templateName: 'BioTime export' }, {
    config, evidence: 'shot', evidenceKey: 'r04-pd565-late-preview',
  })
  if (preview.httpStatus !== 200 || preview.summary.rows !== 2 || preview.summary.valid !== 2
    || preview.summary.invalid !== 0 || !preview.summary.canConfirm || preview.duplicateWarning) {
    throw new Error(`PD-565 two-punch late file did not preview cleanly: ${JSON.stringify(preview)}`)
  }
  const confirmation = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'r04-pd565-late-confirm' })
  if (confirmation.httpStatus !== 200 || !confirmation.batchId || confirmation.insertedCount !== 2) {
    throw new Error(`PD-565 late evidence import failed: ${JSON.stringify(confirmation)}`)
  }
  const cleaning = await t5.readCleaningReport(page, { sourceFileName, batchId: confirmation.batchId }, {
    config, evidence: 'shot', evidenceKey: 'r04-pd565-late-cleaning',
  })
  const query = postreadbackSql.replaceAll('${batchId}', confirmation.batchId)
  const postreadbackRaw = readonlyQuery(query, { name: 'r04-pd565-late-device-readback', config }).result.trim()
  if (!postreadbackRaw) throw new Error('PD-565 post-import SQL read-back was empty.')
  const readback = JSON.parse(postreadbackRaw) as {
    database: string; period: { status: string }; batch: { status: string; rowCount: number; insertedCount: number; warnings: Array<{ code: string; message_ar: string }> }
    events: Array<Record<string, unknown>>; pairs: Array<Record<string, unknown>>; attendanceRecordsOnDate: number
  }
  const closedPeriodWarning = readback.batch?.warnings?.find(w => w.code === 'closed_period_skipped')
  if (readback.database !== config.expectedDb || readback.period?.status !== 'closed'
    || readback.batch?.status !== 'completed_with_warnings' || readback.batch?.rowCount !== 2 || readback.batch?.insertedCount !== 2
    || readback.events.length !== 2 || readback.pairs.length !== 1
    || readback.pairs[0]?.personJobNumber !== '88161' || readback.pairs[0]?.entryDate !== '2026-07-30'
    || readback.attendanceRecordsOnDate !== 0 || !closedPeriodWarning
    || !closedPeriodWarning.message_ar.includes('لم يُنشأ له سجل حضور ولم يُحتسب راتبه')) {
    throw new Error(`PD-565 closed-period attribution did not stay unattributed: ${postreadbackRaw}`)
  }
  const sqlArtifact = `-- Run 04 PD-565 late-device evidence, preflight before import\n${preflightSql};\n\n-- Run 04 PD-565 late-device evidence, read-back after UI import\n${query};\n`
  const safe = { actor: 'U-140/project_manager', source: 'synthetic two-row QA-only BioTime evidence in private-r04; excluded from the oracle', deviceSerial: serial, sourceFileName, filePath, preflight, preview, confirmation, cleaning, readback }
  await mkdir(`${config.runDir}/data`, { recursive: true })
  await mkdir(`${config.runDir}/sql`, { recursive: true })
  await writeFile(`${config.runDir}/sql/r04-pd565-late-device-readback.sql`, sqlArtifact, { mode: 0o600 })
  await writeFile(`${config.runDir}/sql/r04-pd565-late-device-readback.txt`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  await writeFile(`${config.runDir}/data/pd565-late-device-import.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`R04 PD-565 ${JSON.stringify({ actor, previewRows: preview.summary.rows, inserted: confirmation.insertedCount, batchStatus: readback.batch.status, warning: closedPeriodWarning.message_ar, pairCount: readback.pairs.length, attendanceRecordsOnDate: readback.attendanceRecordsOnDate })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

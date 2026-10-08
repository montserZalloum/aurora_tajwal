import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { t5, t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('Pending-day gate refuses a non-R04b database.')
const actor = 'U-140'
const sourceFileName = 'R04-qa-pending-out-only.xlsx'
const filePath = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r04/R04-qa-pending-out-only.xlsx'
const batchStateSql = `SELECT json_build_object(
  'database',current_database(),
  'events',(SELECT COALESCE(json_agg(json_build_object('eventId',e.id,'sourceRow',e.source_row_no,'badge',e.raw_badge,'localAt',to_char(e.punched_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI'),'state',e.punch_state,'person',p.master_job_number,'cleaning',e.cleaning_state)),'[]'::json) FROM punch_event e LEFT JOIN person p ON p.id=e.person_id WHERE e.device_serial='QA-PHX-R04-D1' AND e.raw_badge='R04-9402' AND (e.punched_at AT TIME ZONE 'Asia/Amman')::date=DATE '2026-07-29'),
  'queue',(SELECT COALESCE(json_agg(json_build_object('id',q.id,'kind',q.kind,'status',q.status,'blocksClose',q.blocks_close,'person',p.master_job_number,'subject',q.subject_ref,'evidence',q.evidence,'resolution',q.resolution_kind) ORDER BY q.detected_at),'[]'::json) FROM review_queue_item q LEFT JOIN person p ON p.id=q.person_id WHERE q.person_id=(SELECT id FROM person WHERE master_job_number='88162') AND q.kind='orphan_out' AND q.period='2026-07'),
  'dayRecords',(SELECT count(*) FROM attendance_record ar WHERE ar.person_id=(SELECT id FROM person WHERE master_job_number='88162') AND ar.entry_date=DATE '2026-07-29'))`
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const existingBatchRaw = readonlyQuery(
    `SELECT json_build_object('id',id,'status',status,'sourceFileName',source_file_name,'rowCount',row_count,'insertedCount',inserted_count,'quarantinedCount',quarantined_count)
     FROM import_batch WHERE source_file_name='${sourceFileName}' ORDER BY imported_at DESC LIMIT 1`,
    { name: 'r04-pending-import-existing-batch', config },
  ).result.trim()
  let preview: unknown
  let confirmation: unknown
  let batchId: string
  if (existingBatchRaw) {
    const batch = JSON.parse(existingBatchRaw) as { id: string; status: string; sourceFileName: string; rowCount: number; insertedCount: number; quarantinedCount: number }
    if (batch.status !== 'completed' || batch.rowCount !== 1 || batch.insertedCount !== 1 || batch.quarantinedCount !== 0) {
      throw new Error(`Existing pending-day import batch is not the expected completed one-row batch: ${existingBatchRaw}`)
    }
    batchId = batch.id
    preview = { resumedExistingBatch: true, sourceFileName, note: 'The initial T-5 preview/confirmation are preserved in screenshots/R04-pending-t5-preview.png and screenshots/R04-pending-t5-confirm.png.' }
    confirmation = { resumedExistingBatch: true, ...batch }
  } else {
    const uploaded = await t5.uploadPreview(page, { filePath, deviceSerial: 'QA-PHX-R04-D1', templateName: 'BioTime export' }, { config, evidence: 'shot', evidenceKey: 'R04E-pending-t5-preview' })
    if (uploaded.httpStatus !== 200 || uploaded.summary.rows !== 1 || uploaded.summary.valid !== 1 || uploaded.summary.invalid !== 0 || !uploaded.summary.canConfirm || uploaded.duplicateWarning) {
      throw new Error(`The test-only OUT event did not preview as one valid BioTime row: ${JSON.stringify(uploaded)}`)
    }
    const confirmed = await t5.confirmImport(page, { config, evidence: 'shot', evidenceKey: 'R04E-pending-t5-confirm' })
    if (confirmed.httpStatus !== 200 || !confirmed.batchId || confirmed.insertedCount !== 1) throw new Error(`Pending-day test import failed: ${JSON.stringify(confirmed)}`)
    preview = uploaded
    confirmation = confirmed
    batchId = confirmed.batchId
  }
  const cleaning = await t5.readCleaningReport(page, { sourceFileName, batchId }, { config, evidence: 'shot', evidenceKey: 'R04E-pending-t5-cleaning' })
  const queue = await t7.listQueueByKind(page, { kind: 'orphan_out', siteCode: 'QA-PHX-R04-S1', siteName: 'QA Phosphate R04 Site' }, { config, evidence: 'shot', evidenceKey: 'R04E-pending-t7-orphan-out-queue' })
  const readbackRaw = readonlyQuery(batchStateSql, { name: 'r04-pending-day-import-readback', config }).result.trim()
  if (!readbackRaw) throw new Error('Pending-day import SQL read-back was empty.')
  const readback = JSON.parse(readbackRaw) as { database: string; events: Array<Record<string,unknown>>; queue: Array<Record<string,unknown>>; dayRecords: number }
  const event = readback.events.find(row => row.person === '88162' && row.localAt === '2026-07-29 12:00' && row.state === 'check_out')
  const item = readback.queue.find(row => row.status === 'open' && JSON.stringify(row.subject ?? row.evidence).includes(String(event?.eventId ?? '')))
  if (readback.database !== config.expectedDb || !event || !item || readback.dayRecords !== 0) {
    throw new Error(`Pending-day event did not create an unresolved no-record orphan: ${readbackRaw}`)
  }
  const evidence = {
    database: config.expectedDb, actor: 'U-140/project_manager', source: 'synthetic one-row QA-only event in private-r04; excluded from the source oracle',
    sourceFileName, preview, confirmation, cleaning,
    visibleQueueRows: queue.rows.map(row => ({ id: row.id, kind: row.kind, person_name_ar: row.person_name_ar, subject: row.subject, status: row.status })),
    readback, targetQueueId: item.id,
  }
  await writeFile(`${config.runDir}/data/r04e-pending-day-import.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

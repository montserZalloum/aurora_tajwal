import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { t4, t5, t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('Pending-day read-back refuses a non-R04 database.')
const actor = 'U-140'
const batchId = '01M41NRKR52M7HVGSVPQ37MPDM'
const sourceFileName = 'R04-qa-pending-out-only.xlsx'
const batchStateSql = `SELECT json_build_object(
  'database',current_database(),
  'batch',(SELECT json_build_object('id',b.id,'sourceFileName',b.source_file_name,'status',b.status,'rows',b.row_count,'inserted',b.inserted_count,'quarantined',b.quarantined_count) FROM import_batch b WHERE b.id='${batchId}'),
  'events',(SELECT COALESCE(json_agg(json_build_object('eventId',e.id,'sourceRow',e.source_row_no,'badge',e.raw_badge,'localAt',to_char(e.punched_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI'),'state',e.punch_state,'person',p.master_job_number,'cleaning',e.cleaning_state)),'[]'::json) FROM punch_event e LEFT JOIN person p ON p.id=e.person_id WHERE e.import_batch_id='${batchId}'),
  'queue',(SELECT COALESCE(json_agg(json_build_object('id',q.id,'kind',q.kind,'status',q.status,'blocksClose',q.blocks_close,'person',p.master_job_number,'subject',q.subject_ref,'evidence',q.evidence,'resolution',q.resolution_kind) ORDER BY q.detected_at),'[]'::json) FROM review_queue_item q LEFT JOIN person p ON p.id=q.person_id WHERE q.person_id=(SELECT id FROM person WHERE master_job_number='88162') AND q.kind='orphan_out' AND q.period='2026-07'),
  'dayRecords',(SELECT count(*) FROM attendance_record ar WHERE ar.person_id=(SELECT id FROM person WHERE master_job_number='88162') AND ar.entry_date=DATE '2026-07-29'))`
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const cleaning = await t5.readCleaningReport(page, { sourceFileName, batchId }, { config, evidence: 'shot', evidenceKey: 'R04-pending-t5-cleaning' })
  const queue = await t7.listQueueByKind(page, { kind: 'orphan_out', siteCode: 'QA-PHX-R04-S1', siteName: 'QA Phosphate R04 Site' }, { config, evidence: 'shot', evidenceKey: 'R04-pending-t7-orphan-out-queue' })
  const month = await t4.readEmployeeMonth(page, { alias: 'QA-E02', month: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'R04-pending-t4-e02-july' })
  const readbackRaw = readonlyQuery(batchStateSql, { name: 'r04-pending-day-import-readback', config }).result.trim()
  if (!readbackRaw) throw new Error('Pending-day import SQL read-back was empty.')
  const readback = JSON.parse(readbackRaw) as { database: string; batch: Record<string,unknown>; events: Array<Record<string,unknown>>; queue: Array<Record<string,unknown>>; dayRecords: number }
  const event = readback.events.find(row => row.person === '88162' && row.localAt === '2026-07-29 12:00' && row.state === 'check_out')
  const item = readback.queue.find(row => row.status === 'open' && JSON.stringify(row.subject).includes(String(event?.eventId ?? '')))
  if (readback.database !== config.expectedDb || !event || !item || readback.dayRecords !== 0) {
    throw new Error(`Pending-day event did not create an unresolved no-record orphan: ${readbackRaw}`)
  }
  const targetDay = month.rows.find((row: any) => JSON.stringify(row).includes('2026-07-29') || String(row.day ?? '') === '29') ?? null
  const evidence = {
    database: config.expectedDb, actor: 'U-140/project_manager', source: 'synthetic one-row QA-only event in private-r04; excluded from the source oracle',
    sourceFileName, batchId, cleaning,
    visibleQueueRows: queue.rows.map(row => ({ id: row.id, kind: row.kind, person_name_ar: row.person_name_ar, subject: row.subject, status: row.status })),
    monthDay: targetDay, monthRows: month.rows, monthSummary: month.totals, readback, targetQueueId: item.id,
  }
  await writeFile(`${config.runDir}/data/pending-day-import.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

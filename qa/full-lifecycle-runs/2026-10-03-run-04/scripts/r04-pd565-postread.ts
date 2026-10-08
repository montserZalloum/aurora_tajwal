import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { t5 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('PD-565 post-read refuses a non-R04 database.')
const batchId = '01M42W0Z7R0FDX4B6RPP1NF3CC'
const sourceFileName = 'R04-QA-PD565-LATE-DEVICE-E01-2026-07-30.xlsx'
const queries = {
  period: `SELECT current_database() AS database, ap.id AS period_id, d.code AS department_code, ap.year_month, ap.status AS period_status FROM accounting_period ap JOIN department d ON d.id=ap.department_id WHERE ap.id='01M41R1X4QVQQTPT61D00VF008'`,
  batch: `SELECT id AS batch_id, source_file_name, status, row_count, inserted_count, quarantined_count, warnings FROM import_batch WHERE id='${batchId}'`,
  events: `SELECT pe.id AS event_id, pe.source_row_no, pe.raw_badge, to_char(pe.punched_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI') AS local_at, pe.punch_state, pe.cleaning_state, pe.resolution_status, p.master_job_number, pe.import_batch_id FROM punch_event pe LEFT JOIN person p ON p.id=pe.person_id WHERE pe.import_batch_id='${batchId}' ORDER BY pe.source_row_no`,
  pairs: `SELECT pp.id AS pair_id, to_char(pp.entry_date,'YYYY-MM-DD') AS entry_date, to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI') AS in_at, to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI') AS out_at, p.master_job_number, pp.employment_contract_id, pp.origin, pp.held_by_item_id, pp.import_batch_id FROM punch_pair pp LEFT JOIN person p ON p.id=pp.person_id WHERE pp.import_batch_id='${batchId}'`,
  attendance: `SELECT count(*) AS attendance_records_on_date, count(*) FILTER (WHERE ar.punch_pair_id IS NOT NULL) AS device_backed_records_on_date FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.master_job_number='88161' AND ar.entry_date=DATE '2026-07-30'`,
}
const sqlResults = Object.fromEntries(Object.entries(queries).map(([key, sql]) => [key, readonlyQuery(sql, { name: `r04-pd565-${key}`, config }).result.trim()]))
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const importList = await t5.readImportList(page, { sourceFileName }, { config, evidence: 'shot', evidenceKey: 'r04-pd565-late-import-list' })
  const cleaning = await t5.readCleaningReport(page, { sourceFileName, batchId }, { config, evidence: 'shot', evidenceKey: 'r04-pd565-late-cleaning-readback' })
  const safe = { database: config.expectedDb, actor: 'U-140/project_manager', batchId, sourceFileName, importList, cleaning, sqlResults }
  await mkdir(`${config.runDir}/data`, { recursive: true })
  await writeFile(`${config.runDir}/data/pd565-late-device-postread.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`R04 PD-565 post-read ${JSON.stringify({ actor: safe.actor, visibleImportRows: importList.matchingVisibleRows, cleaningStatus: cleaning.status, pairSummary: sqlResults.pairs, attendance: sqlResults.attendance })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

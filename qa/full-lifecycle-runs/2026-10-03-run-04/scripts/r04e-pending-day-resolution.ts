import { readFile, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/sql.js'
import { t4, t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('Pending-day resolution refuses a non-R04c database.')
const browser = await launchBrowser(config)
const reviewerContext = await createContext(browser, { config, userId: 'U-140' })
const attendanceContext = await createContext(browser, { config, userId: 'U-104' })
try {
  const reviewerPage = await loginAs(reviewerContext, 'U-140', config)
  const queue = await t7.listQueueByKind(reviewerPage, { kind: 'orphan_out', siteCode: 'QA-PHX-R04-S1', siteName: 'QA Phosphate R04 Site' }, { config })
  const pendingImport = JSON.parse(await readFile(`${config.runDir}/data/r04e-pending-day-import.json`, 'utf8')) as { targetQueueId: string }
  const target = queue.rows.find((row) => row.id === pendingImport.targetQueueId)
  if (!target || target.status !== 'open') throw new Error('The R04c QA-E02 synthetic orphan OUT is not open in the R04 site queue.')
  const before = await t7.openItem(reviewerPage, { id: target.id }, { config, evidence: 'shot', evidenceKey: 'R04E-pending-orphan-open-before-resolution' })
  const resolution = await t7.resolveItem(reviewerPage, { resolution: 'discarded' }, { config, evidence: 'shot', evidenceKey: 'R04E-pending-orphan-discarded' })

  const attendancePage = await loginAs(attendanceContext, 'U-104', config)
  const day = await t4.readEmployeeMonth(attendancePage, { alias: 'QA-E02', month: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'R04E-pending-day-after-resolution-t4' })
  const candidates = day.rows.flatMap((row: any) =>
    row.cells?.filter((cell: any) => cell.date === '2026-07-29').map((cell: any) => ({ contract: row.employment_contract_id, cell })) ?? [],
  )
  const july29 = candidates.find((item: any) => item.cell.attendance?.status === 'absent' && item.cell.attendance?.absence_rule_id !== null)?.cell
    ?? candidates[0]?.cell
  if (!july29 || july29.attendance?.status !== 'absent' || july29.attendance_record_id !== null
    || july29.attendance?.absence_rule_id === null || (july29.attendance?.pending_reasons?.length ?? 0) !== 0) {
    throw new Error(`T-4 did not read back an absence-policy absent state without a record or pending reasons: ${JSON.stringify(candidates)}`)
  }
  const queueReadback = JSON.parse(readonlyQuery(
    `SELECT json_build_object('database',current_database(),'status',q.status,'resolution',q.resolution_kind,
      'recordCount',(SELECT count(*) FROM attendance_record ar WHERE ar.person_id=q.person_id AND ar.entry_date=DATE '2026-07-29'))::text
     FROM review_queue_item q WHERE q.id='${target.id}'`,
    { name: 'r04e-pending-day-resolution-readback', config },
  ).result.trim()) as { database: string; status: string; resolution: string; recordCount: number }
  if (queueReadback.database !== config.expectedDb || queueReadback.status !== 'resolved'
    || queueReadback.resolution !== 'discarded' || queueReadback.recordCount !== 0) {
    throw new Error(`T-7 resolution SQL read-back differs from the absence policy outcome: ${JSON.stringify(queueReadback)}`)
  }
  const evidence = {
    database: config.expectedDb,
    actor: 'U-140/project_manager',
    syntheticQueueItem: target.id,
    before,
    resolution,
    afterDay: {
      date: july29.date,
      status: july29.attendance.status,
      attendance_record_id: july29.attendance_record_id,
      pending_reasons: july29.attendance.pending_reasons ?? [],
      absence_rule_id: july29.attendance.absence_rule_id,
    },
    queueReadback,
    payrollAction: 'not run; delta 4 excludes payroll retesting',
  }
  await writeFile(`${config.runDir}/data/r04e-pending-day-resolution.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(reviewerContext)
  await closeContext(attendanceContext)
  await browser.close()
}

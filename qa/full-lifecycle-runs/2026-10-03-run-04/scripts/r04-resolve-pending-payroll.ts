import { readFile, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/errors.js'
import { p2, t4, t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new Error('Pending-day resolution refuses a non-R04b database.')
const browser = await launchBrowser(config)
const reviewerContext = await createContext(browser, { config, userId: 'U-140' })
const payrollContext = await createContext(browser, { config, userId: 'U-104' })
function failure(error: unknown) {
  if (error instanceof ProductError) return { type: 'ProductError', kind: error.kind, status: error.status ?? null, message: error.message, payload: error.payload ?? null }
  return { type: error instanceof Error ? error.name : 'unknown', message: error instanceof Error ? error.message : String(error) }
}

try {
  const reviewerPage = await loginAs(reviewerContext, 'U-140', config)
  const queue = await t7.listQueueByKind(reviewerPage, { kind: 'orphan_out', siteCode: 'QA-PHX-R04-S1', siteName: 'QA Phosphate R04 Site' }, { config })
  const pendingImport = JSON.parse(await readFile(`${config.runDir}/data/pending-day-import.json`, 'utf8')) as { targetQueueId: string }
  const target = queue.rows.find((row) => row.id === pendingImport.targetQueueId)
  if (!target || target.status !== 'open') throw new Error('The selected synthetic QA-E02 orphan OUT is not open in the R04 site queue.')
  const before = await t7.openItem(reviewerPage, { id: target.id }, { config, evidence: 'shot', evidenceKey: 'R04-pending-orphan-open-before-resolution' })
  const resolution = await t7.resolveItem(reviewerPage, { resolution: 'discarded' }, { config, evidence: 'shot', evidenceKey: 'R04-pending-orphan-discarded' })

  const payrollPage = await loginAs(payrollContext, 'U-104', config)
  const day = await t4.readEmployeeMonth(payrollPage, { alias: 'QA-E02', month: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'R04-pending-day-after-resolution-t4' })
  const july29Candidates = day.rows.flatMap((row: any) =>
    row.cells?.filter((cell: any) => cell.date === '2026-07-29').map((cell: any) => ({ contract: row.employment_contract_id, cell })) ?? [],
  )
  const july29 = july29Candidates.find((item: any) => item.cell.attendance?.status === 'absent' && item.cell.attendance?.absence_rule_id !== null)?.cell
    ?? july29Candidates[0]?.cell
  let payroll: unknown
  try {
    payroll = await p2.runPayroll(payrollPage, { month: '2026-07', scope: 'QA Phosphate R04 Operations', stage: 'audit' }, { config, evidence: 'shot', evidenceKey: 'R04-pending-payroll-after-resolution' })
  } catch (error) { payroll = { refused: true, error: failure(error) } }

  const evidence = {
    database: config.expectedDb,
    syntheticQueueItem: target.id,
    queueCountForSite: queue.rows.length,
    queueRows: queue.rows.map((row) => ({ id: row.id, kind: row.kind, status: row.status, subject: row.subject })),
    before,
    resolution,
    afterDay: july29 ? {
      date: july29.date,
      status: july29.attendance?.status ?? null,
      attendance_record_id: july29.attendance_record_id,
      pending_reasons: july29.attendance?.pending_reasons ?? [],
      absence_rule_id: july29.attendance?.absence_rule_id ?? null,
    } : null,
    payrollAttempt: payroll,
  }
  await writeFile(`${config.runDir}/data/pending-day-resolution-payroll.json`, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(evidence)}\n`)
} finally {
  await closeContext(reviewerContext)
  await closeContext(payrollContext)
  await browser.close()
}

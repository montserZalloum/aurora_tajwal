import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { t4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04') throw new Error('Rest-day classification read refuses a non-R04 database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const month = await t4.readEmployeeMonth(page, { alias: 'QA-E03', month: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'R04-rest-day-classification-after-acceptance' })
  const result = {
    database: config.expectedDb,
    alias: 'QA-E03', month: '2026-07',
    totals: month.totals,
    restDates: (month.rows as any[]).flatMap((row) => (row.cells ?? []).filter((cell: any) => ['2026-07-13','2026-07-14','2026-07-27','2026-07-28'].includes(cell.date)).map((cell: any) => ({ date: cell.date, recordId: cell.attendance_record_id, status: cell.attendance?.status, dayKind: cell.day_kind, payable: cell.payable_seconds, segments: cell.segments, coverage: row.classification_coverage }))),
    visibleTotals: month.visibleTotals,
  }
  await writeFile(`${config.runDir}/data/rest-day-classification-after-acceptance.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

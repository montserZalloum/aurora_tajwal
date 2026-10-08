import { writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { t16 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04c') throw new Error('July T-16 approval refuses a non-R04b database.')
const dates = [
  '2026-07-01','2026-07-02','2026-07-03','2026-07-05','2026-07-06','2026-07-07','2026-07-08','2026-07-09','2026-07-10','2026-07-11',
  '2026-07-12','2026-07-13','2026-07-14','2026-07-15','2026-07-16','2026-07-17','2026-07-18','2026-07-19','2026-07-20','2026-07-21',
  '2026-07-22','2026-07-23','2026-07-24','2026-07-25','2026-07-26','2026-07-27','2026-07-28','2026-07-30','2026-07-31',
]
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const decisions: Array<Record<string, unknown>> = []
  for (const [index, date] of dates.entries()) {
    const evidenceOptions = index === 0 || index === dates.length - 1
      ? { config, evidence: 'shot' as const, evidenceKey: index === 0 ? 'R04C-T16-first-sheet-final-approved' : 'R04C-T16-last-sheet-final-approved' }
      : { config }
    const result = await t16.approve(page, {
      date,
      client: 'شركة مناجم الفوسفات الأردنية',
      site: 'QA Phosphate R04 Site',
      department: 'QA Phosphate R04 Operations',
      route: 'final',
    }, evidenceOptions)
    if (result.status < 200 || result.status >= 300) throw new Error(`T-16 approval returned HTTP ${result.status} for ${date}.`)
    decisions.push({ date, status: result.status, response: result.json })
    await writeFile(`${config.runDir}/data/r04c-t16-july-approval-routing.json`, `${JSON.stringify({ database: config.expectedDb, actor: 'U-140/project_manager', nextOwner: 'U-171/external_client_rep', dateCount: dates.length, decisions }, null, 2)}\n`, { mode: 0o600 })
  }
  process.stdout.write(`${JSON.stringify({ database: config.expectedDb, actor: 'U-140/project_manager', dateCount: dates.length, decisions })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

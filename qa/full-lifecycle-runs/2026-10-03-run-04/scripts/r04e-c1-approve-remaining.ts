import { readFile, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { c1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('July C-1 continuation refuses a non-R04e database.')
const path = `${config.runDir}/data/r04e-c1-july-client-approval-routing.json`
const prior = JSON.parse(await readFile(path, 'utf8')) as { database: string; actor: string; decisions: Array<Record<string, unknown>> }
if (prior.database !== config.expectedDb || prior.actor !== 'U-171/external_client_rep') throw new Error('C-1 continuation found a mismatched prior log.')
const allDates = [
  '2026-07-01','2026-07-02','2026-07-03','2026-07-05','2026-07-06','2026-07-07','2026-07-08','2026-07-09','2026-07-10','2026-07-11',
  '2026-07-12','2026-07-13','2026-07-14','2026-07-15','2026-07-16','2026-07-17','2026-07-18','2026-07-19','2026-07-20','2026-07-21',
  '2026-07-22','2026-07-23','2026-07-24','2026-07-25','2026-07-26','2026-07-27','2026-07-28','2026-07-30','2026-07-31',
]
const completed = new Set(prior.decisions.map((row) => String(row.date)))
const remaining = allDates.filter((date) => !completed.has(date))
const decisions = [...prior.decisions]
for (let offset = 0; offset < remaining.length; offset += 4) {
  const batch = remaining.slice(offset, offset + 4)
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-171' })
  try {
    const page = await loginAs(context, 'U-171', config, 'external')
    for (const date of batch) {
      const first = decisions.length === prior.decisions.length
      const isLast = completed.size + decisions.filter((row) => !completed.has(String(row.date))).length === allDates.length - 1
      const opts = first || isLast
        ? { config, evidence: 'shot' as const, evidenceKey: first ? 'R04E-C1-first-sheet-completed' : 'R04E-C1-last-sheet-completed' }
        : { config }
      const result = await c1.approveSheet(page, { date, department: 'QA Phosphate R04 Operations', route: 'final' }, opts)
      if (result.status < 200 || result.status >= 300) throw new Error(`C-1 approval returned HTTP ${result.status} for ${date}.`)
      decisions.push({ date, status: result.status, response: result.json })
      await writeFile(path, `${JSON.stringify({ database: config.expectedDb, actor: 'U-171/external_client_rep', dateCount: allDates.length, decisions, resumedAt: prior.decisions.length }, null, 2)}\n`, { mode: 0o600 })
    }
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
process.stdout.write(`${JSON.stringify({ database: config.expectedDb, actor: 'U-171/external_client_rep', dateCount: allDates.length, completed: decisions.length, resumed: prior.decisions.length })}\n`)

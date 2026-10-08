import { readFile, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/auth.js'
import { c1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('July C-1 continuation refuses a non-R04b database.')
const priorPath = `${config.runDir}/data/r04e-c1-july-client-approval-routing.json`
const prior = JSON.parse(await readFile(priorPath, 'utf8')) as { decisions: Array<Record<string, unknown>> }
if (prior.decisions.length !== 15) throw new Error(`Expected 15 prior client approvals, got ${prior.decisions.length}.`)
const dates = ['2026-07-17','2026-07-18','2026-07-19','2026-07-20','2026-07-21','2026-07-22','2026-07-23','2026-07-24','2026-07-25','2026-07-26','2026-07-27','2026-07-28','2026-07-30','2026-07-31']
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-171' })
try {
  const page = await loginAs(context, 'U-171', config, 'external')
  const decisions = [...prior.decisions]
  for (const [index, date] of dates.entries()) {
    const evidenceOptions = index === 0 || index === dates.length - 1
      ? { config, evidence: 'shot' as const, evidenceKey: index === 0 ? 'R04E-C1-resumed-jul17-completed' : 'R04E-C1-last-sheet-completed' }
      : { config }
    const result = await c1.approveSheet(page, { date, department: 'QA Phosphate R04 Operations', route: 'final' }, evidenceOptions)
    if (result.status < 200 || result.status >= 300) throw new Error(`C-1 approval returned HTTP ${result.status} for ${date}.`)
    decisions.push({ date, status: result.status, response: result.json })
    await writeFile(priorPath, `${JSON.stringify({ database: config.expectedDb, actor: 'U-171/external_client_rep', dateCount: dates.length + 15, decisions }, null, 2)}\n`, { mode: 0o600 })
  }
  process.stdout.write(`${JSON.stringify({ database: config.expectedDb, actor: 'U-171/external_client_rep', priorCount: 15, resumedCount: dates.length, totalCount: decisions.length, resumed: decisions.slice(15) })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

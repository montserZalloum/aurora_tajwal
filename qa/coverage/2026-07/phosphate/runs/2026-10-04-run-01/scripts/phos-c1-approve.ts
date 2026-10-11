import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { c1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('C-1 approval refuses non-Phosphate QA DB.')
const date = '2026-07-01'
const department = 'الفوسفات'
const login = 'qa-phos-client-rep'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: login })
const originalPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
if (!originalPassword) throw new Error('QA seeded-account password is unavailable.')
process.env.SEED_DEFAULT_PASSWORD = `${originalPassword}A18-QA!2026`
const result: Record<string, unknown> = {
  date, departmentCode: 'PHOSPHATE',
  priorStages: [
    { stage: 'T-2 materialise', status: 'read' },
    { stage: 'T-2 sign/send', status: 'done', httpStatus: 200 },
    { stage: 'T-16 department-head approve', status: 'done', httpStatus: 200 },
    { stage: 'T-16 HR approve', status: 'done', httpStatus: 200 },
  ],
}
try {
  const page = await loginAs(context, login, config, 'external')
  const before = await c1.readClientSheets(page, { date, department }, { config })
  const actionable = before.rows.filter((row) => row.hasApprove).length
  if (actionable !== 1) throw new Error(`C-1 expected one actionable daily sheet; observed ${actionable}.`)
  const approval = await c1.approveSheet(page, { date, department, route: 'final' }, { config })
  const response = approval as { status?: number }
  if (typeof response.status !== 'number' || response.status < 200 || response.status >= 300) throw new Error('C-1 approval did not return a successful status.')
  const after = await c1.readClientSheets(page, { date, department }, { config })
  const remaining = after.rows.filter((row) => row.hasApprove).length
  Object.assign(result, {
    c1: { status: 'done', httpStatus: response.status, beforeSheetCount: before.count, beforeActionableCount: actionable, afterSheetCount: after.count, afterActionableCount: remaining },
  })
  mkdirSync(`${runDir}/data`, { recursive: true })
  writeFileSync(`${runDir}/data/daily-sheets-one.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  process.env.SEED_DEFAULT_PASSWORD = originalPassword
  await closeContext(context)
  await browser.close()
}

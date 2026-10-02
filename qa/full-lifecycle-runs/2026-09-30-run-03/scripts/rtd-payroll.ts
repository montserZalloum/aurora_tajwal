import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/errors.js'
import { p1, p2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03rt_open') throw new Error('Rtd payroll flow refuses a non-open retest database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()

const actor = 'QA-R03-PAYROLL-PROP'
const period = { month: '2026-07', scope: 'QA Phosphate R03 Operations' }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const dashboard = await p1.readCycleDashboard(page, { month: period.month }, { config, evidence: 'shot', evidenceKey: 'RTD-P1-cycle-july' })
  const selectedPeriod = await p2.selectPeriod(page, period, { config })
  const result: Record<string, unknown> = {
    database: config.expectedDb,
    period: period.month,
    scope: period.scope,
    actor,
    dashboard,
    selectedPeriod,
    stages: [],
  }
  const stages = result.stages as Array<Record<string, unknown>>
  for (const stage of ['audit', 'post_audit', 'payment'] as const) {
    try {
      const run = await p2.runPayroll(page, period && { ...period, stage }, {
        config,
        evidence: 'shot',
        evidenceKey: `RTD-P2-${stage}-july`,
      })
      stages.push({ stage, outcome: 'action-returned', run })
      if (/محجوب|فشل/.test(run.status)) break
    } catch (error) {
      if (!(error instanceof ProductError)) throw error
      stages.push({ stage, outcome: 'refused', status: error.status, kind: error.kind, message: error.message })
      break
    }
  }
  writeFileSync(`${runDir}/data/RTD-payroll-lifecycle.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

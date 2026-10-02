import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('Close approval refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const actor = 'QA-R03-ONBOARD-APP'
const period = { month: '2026-07', scope: 'QA Phosphate R03 Operations' }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const approval = await p11.approve(page, period, { config, evidence: 'shot', evidenceKey: 'C-P11-close-HR-independent-approval' })
  const readinessAfter = await p11.readReadiness(page, period, { config, evidence: 'shot', evidenceKey: 'C-P11-closed-snapshot' })
  const result = {
    database: config.expectedDb,
    stage: 'C3 close approval',
    originalProposer: 'QA-R03-SOD',
    policyRequiredApproverRole: 'hr (shipped default)',
    initialWrongRoleActor: 'QA-R03-CLOSE-APP (project_manager; control disabled by policy)',
    actor,
    distinctApproval: { httpStatus: approval.status },
    readinessAfter,
    finalVerdict: approval.status >= 200 && approval.status < 300 ? 'closed with distinct HR approver' : 'approval not completed',
  }
  writeFileSync(`${runDir}/data/c-close-workflow.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

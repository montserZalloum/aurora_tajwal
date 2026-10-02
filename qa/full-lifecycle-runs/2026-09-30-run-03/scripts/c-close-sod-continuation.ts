import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/errors.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('Close workflow refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const period = { month: '2026-07', scope: 'QA Phosphate R03 Operations' }
const initialProposer = 'QA-R03-CLOSE-PROP'
const sodActor = 'QA-R03-SOD'
const approverId = 'QA-R03-CLOSE-APP'
async function continueCloseWorkflow() {
const browser = await launchBrowser(config)
let initialContext: Awaited<ReturnType<typeof createContext>> | undefined
let sodContext: Awaited<ReturnType<typeof createContext>> | undefined
let approverContext: Awaited<ReturnType<typeof createContext>> | undefined
const result: Record<string, unknown> = JSON.parse(readFileSync(`${runDir}/data/c-close-workflow.json`, 'utf8'))
result.sodProbeActor = sodActor
const save = () => writeFileSync(`${runDir}/data/c-close-workflow.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
try {
  initialContext = await createContext(browser, { config, userId: initialProposer })
  const initialPage = await loginAs(initialContext, initialProposer, config)
  const withdrawnInitial = await p11.withdraw(initialPage, { ...period, reason: 'DERIVED QA role-matrix correction: withdraw the request before testing with a dual-capability proposer.' }, { config, evidence: 'shot', evidenceKey: 'C-P11-close-initial-role-probe-withdrawn' })
  result.initialRoleProbeWithdrawal = { httpStatus: withdrawnInitial.status, actor: initialProposer }

  sodContext = await createContext(browser, { config, userId: sodActor })
  const sodPage = await loginAs(sodContext, sodActor, config)
  const proposal = await p11.propose(sodPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-close-sod-proposal' })
  result.sodProposal = { httpStatus: proposal.status, actor: sodActor, capabilities: ['payroll_accountant', 'project_manager'] }
  let selfStatus: number | undefined
  try {
    const self = await p11.approve(sodPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-close-sod-self-approval' })
    result.sodSelfApproval = { httpStatus: self.status, classification: 'PRODUCT — same-person close approval succeeded' }
  } catch (error) {
    if (!(error instanceof ProductError)) throw error
    selfStatus = error.status
    result.sodSelfApproval = { httpStatus: error.status, kind: error.kind, message: error.message, classification: error.status === 403 || error.status === 409 ? 'PASS — same actor refused by UI/API' : 'UNVERIFIED — unexpected refusal' }
  }
  if (selfStatus !== 403 && selfStatus !== 409) {
    save()
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    return
  }

  const withdrawn = await p11.withdraw(sodPage, { ...period, reason: 'DERIVED QA separation-of-duties close test; withdraw the first request and re-propose for independent approval.' }, { config, evidence: 'shot', evidenceKey: 'C-P11-close-sod-withdrawn' })
  result.sodWithdrawal = { httpStatus: withdrawn.status }
  const reproposal = await p11.propose(sodPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-close-sod-reproposal' })
  result.sodReproposal = { httpStatus: reproposal.status }

  approverContext = await createContext(browser, { config, userId: approverId })
  const approverPage = await loginAs(approverContext, approverId, config)
  const approval = await p11.approve(approverPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-close-distinct-approval' })
  result.distinctApproval = { httpStatus: approval.status, actor: approverId }
  result.readinessAfter = await p11.readReadiness(approverPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-closed-snapshot' })
  result.finalVerdict = approval.status >= 200 && approval.status < 300 ? 'closed with distinct approver' : 'approval not completed'
  save()
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  if (approverContext) await closeContext(approverContext)
  if (sodContext) await closeContext(sodContext)
  if (initialContext) await closeContext(initialContext)
  await browser.close()
}
}
await continueCloseWorkflow()

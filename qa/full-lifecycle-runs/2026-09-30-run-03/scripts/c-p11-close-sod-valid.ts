import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/errors.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('P-11 SoD check refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const period = { month: '2026-07', scope: 'QA Phosphate R03 Operations' }
const proposer = 'QA-R03-SOD'
const approver = 'QA-R03-CLOSE-APP'
const browser = await launchBrowser(config)
const proposerContext = await createContext(browser, { config, userId: proposer })
let approverContext: Awaited<ReturnType<typeof createContext>> | undefined
try {
  const proposerPage = await loginAs(proposerContext, proposer, config)
  const before = await p11.readReadiness(proposerPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-SOD-reopened-ready' })
  const proposal = await p11.propose(proposerPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-SOD-propose' })
  let selfApproval: Record<string, unknown>
  let selfStatus: number | undefined
  try {
    const response = await p11.approve(proposerPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-SOD-self-approval-valid' })
    selfApproval = { status: response.status, result: 'unexpected approval success', verdict: 'PRODUCT DEFECT' }
  } catch (error) {
    if (!(error instanceof ProductError)) throw error
    selfStatus = error.status
    const payload = error.payload as any
    selfApproval = { status: error.status ?? null, kind: error.kind, code: payload?.error?.code ?? payload?.code ?? null, verdict: error.status === 409 ? 'PASS — service refused same actor' : 'UNVERIFIED' }
  }

  const withdrawn = await p11.withdraw(proposerPage, { ...period, reason: 'DERIVED QA close SoD: withdraw the self-proposed request before independent approval.' }, { config, evidence: 'shot', evidenceKey: 'C-P11-SOD-withdrawn' })
  const reproposed = await p11.propose(proposerPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-SOD-reproposal' })
  approverContext = await createContext(browser, { config, userId: approver })
  const approverPage = await loginAs(approverContext, approver, config)
  const approval = await p11.approve(approverPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-independent-HR-approval' })
  const finalReadiness = await p11.readReadiness(approverPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-final-closed-snapshot' })
  const result = {
    database: config.expectedDb, period: '2026-07',
    policy: { proposerRole: 'payroll_accountant', approverRole: 'hr' },
    actors: { proposer, samePersonSoDActorRoles: ['payroll_accountant', 'project_manager', 'hr'], distinctApprover: approver },
    readinessBefore: before,
    proposalStatus: proposal.status,
    samePersonAttempt: selfApproval,
    withdrawalStatus: withdrawn.status,
    reproposalStatus: reproposed.status,
    distinctApprovalStatus: approval.status,
    finalReadiness,
    finalVerdict: selfStatus === 409 && approval.status >= 200 && approval.status < 300 && finalReadiness.status === 'مقفل' ? 'PASS — same-person refused; independent HR approval closed month' : 'UNVERIFIED — inspect recorded statuses',
  }
  writeFileSync(`${runDir}/data/c-p11-close-sod-valid.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  if (approverContext) await closeContext(approverContext)
  await closeContext(proposerContext)
  await browser.close()
}

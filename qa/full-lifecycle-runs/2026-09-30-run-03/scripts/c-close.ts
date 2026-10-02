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
const proposerId = 'QA-R03-CLOSE-PROP'
const approverId = 'QA-R03-CLOSE-APP'
async function runCloseWorkflow() {
const browser = await launchBrowser(config)
const proposerContext = await createContext(browser, { config, userId: proposerId })
let approverContext: Awaited<ReturnType<typeof createContext>> | undefined
const result: Record<string, unknown> = { database: config.expectedDb, period, proposer: proposerId, approver: approverId }
const save = () => writeFileSync(`${runDir}/data/c-close-workflow.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
try {
  const proposerPage = await loginAs(proposerContext, proposerId, config)
  result.readinessBefore = await p11.readReadiness(proposerPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-readiness-before-close' })
  let first: Awaited<ReturnType<typeof p11.propose>> | undefined
  try {
    first = await p11.propose(proposerPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-first-close-proposal' })
    result.firstProposal = { httpStatus: first.status }
  } catch (error) {
    if (!(error instanceof ProductError)) throw error
    result.firstProposalRefusal = { httpStatus: error.status, kind: error.kind, message: error.message, classification: error.status === 409 ? 'environment/business gate' : 'product or harness review needed' }
    save()
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    return
  }

  let selfApprovalStatus: number | undefined
  try {
    const selfApproval = await p11.approve(proposerPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-self-approval-attempt' })
    result.sameProposerApproval = { httpStatus: selfApproval.status, classification: 'PRODUCT — same-proposer close approval succeeded' }
  } catch (error) {
    if (!(error instanceof ProductError)) throw error
    selfApprovalStatus = error.status
    result.sameProposerApproval = { httpStatus: error.status, kind: error.kind, message: error.message, classification: error.status === 409 ? 'PASS — self-approval refused' : 'UNVERIFIED — unexpected refusal' }
  }
  if (selfApprovalStatus !== 409) {
    save()
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    return
  }

  const withdrawal = await p11.withdraw(proposerPage, { ...period, reason: 'DERIVED QA separation-of-duties close-flow test; withdraw before re-proposing.' }, { config, evidence: 'shot', evidenceKey: 'C-P11-close-withdrawn' })
  result.withdrawal = { httpStatus: withdrawal.status }
  const second = await p11.propose(proposerPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-close-reproposed' })
  result.secondProposal = { httpStatus: second.status }

  approverContext = await createContext(browser, { config, userId: approverId })
  const approverPage = await loginAs(approverContext, approverId, config)
  const approval = await p11.approve(approverPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-close-distinct-approval' })
  result.distinctApproval = { httpStatus: approval.status }
  result.readinessAfter = await p11.readReadiness(approverPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-closed-snapshot' })
  save()
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  if (approverContext) await closeContext(approverContext)
  await closeContext(proposerContext)
  await browser.close()
}
}
await runCloseWorkflow()

import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('Close workflow refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const period = { month: '2026-07', scope: 'QA Phosphate R03 Operations' }
const sodActor = 'QA-R03-SOD'
const approverId = 'QA-R03-CLOSE-APP'
const result: Record<string, unknown> = JSON.parse(readFileSync(`${runDir}/data/c-close-workflow.json`, 'utf8'))
const uiState = JSON.parse(readFileSync(`${runDir}/data/c-close-ui-state.json`, 'utf8')) as { approveControl: { visible: boolean; enabled: boolean } }
result.dualCapabilityUiRefusal = {
  actor: sodActor,
  visible: uiState.approveControl.visible,
  enabled: uiState.approveControl.enabled,
  actionAttempt: 'p11.approve timed out with no request because the control was disabled',
  classification: !uiState.approveControl.enabled ? 'PASS — UI disabled self-approval; harness timeout captured separately' : 'UNVERIFIED',
}
async function finishClose() {
  const browser = await launchBrowser(config)
  const sodContext = await createContext(browser, { config, userId: sodActor })
  let approverContext: Awaited<ReturnType<typeof createContext>> | undefined
  const save = () => writeFileSync(`${runDir}/data/c-close-workflow.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  try {
    const sodPage = await loginAs(sodContext, sodActor, config)
    const withdrawn = await p11.withdraw(sodPage, { ...period, reason: 'DERIVED QA dual-capability SoD test; withdraw the self-approval-blocked request before independent approval.' }, { config, evidence: 'shot', evidenceKey: 'C-P11-close-sod-withdrawn' })
    result.sodWithdrawal = { httpStatus: withdrawn.status, actor: sodActor }
    const reproposal = await p11.propose(sodPage, period, { config, evidence: 'shot', evidenceKey: 'C-P11-close-sod-reproposal' })
    result.sodReproposal = { httpStatus: reproposal.status, actor: sodActor }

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
    await closeContext(sodContext)
    await browser.close()
  }
}
await finishClose()

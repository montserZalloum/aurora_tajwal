import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/errors.js'
import { p4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('Payroll override refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const lineKey = 'الأجر الأساسي'
const proposerId = 'QA-R03-SOD'
const approverId = 'QA-R03-PAYROLL-APP'
const browser = await launchBrowser(config)
const proposerContext = await createContext(browser, { config, userId: proposerId })
let approverContext: Awaited<ReturnType<typeof createContext>> | undefined
try {
  const proposerPage = await loginAs(proposerContext, proposerId, config)
  const before = await p4.readPayslip(proposerPage, { person: 'QA-E02', month: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'C-P4-E02-override-before' })
  const basic = before.lines.find((line) => line.text.startsWith(lineKey))
  if (!basic) throw new Error('QA-E02 basic line is absent from P-4.')
  const proposal = await p4.proposeOverride(proposerPage, {
    person: 'QA-E02', month: '2026-07', line: lineKey,
    appliedValue: '191.75', reason: 'تعليق صرف — موقف',
    note: 'DERIVED QA-only override lifecycle: adjust the basic-hours quantity by +0.25 h; no customer source correction is asserted.',
  }, { config, evidence: 'shot', evidenceKey: 'C-P4-E02-override-proposed' })
  const overrideId = (proposal.json as { id?: string; override?: { id?: string } }).id ??
    (proposal.json as { override?: { id?: string } }).override?.id
  if (!overrideId) throw new Error(`P-4 proposal response omitted its reference: ${JSON.stringify(proposal.json)}`)

  let selfApproval: unknown
  let selfHttpStatus: number | undefined
  try {
    const result = await p4.approveOverride(proposerPage, { person: 'QA-E02', month: '2026-07', line: lineKey, override: overrideId }, { config, evidence: 'shot', evidenceKey: 'C-P4-SOD-self-approval' })
    selfApproval = { result: result.json, classification: 'PRODUCT — same-person SoD control failed' }
  } catch (error) {
    if (!(error instanceof ProductError)) throw error
    selfHttpStatus = error.status
    selfApproval = { httpStatus: error.status, code: error.code, message: error.message, classification: error.status === 409 ? 'PASS — refused in UI/API' : 'UNVERIFIED — refusal was not the expected 409' }
  }

  const base = {
    database: config.expectedDb,
    period: '2026-07',
    case: 'DERIVED — QA-E02 basic-hours quantity +0.25 h; no source-supported payroll correction is asserted.',
    actors: { proposer: proposerId, approver: approverId, dualCapabilitySoDProbe: proposerId },
    lineBefore: { type: 'basic hours', amount: basic.amount, quantity: basic.quantity },
    lineAfterRequested: '191.75 h',
    proposal: proposal.json,
    selfApproval,
  }
  if (selfHttpStatus !== 409) {
    writeFileSync(`${runDir}/data/c-p4-override-sod.json`, `${JSON.stringify(base, null, 2)}\n`, { mode: 0o600 })
    throw new Error(`Expected same-person approval refusal 409; saw ${JSON.stringify(selfApproval)}`)
  }

  approverContext = await createContext(browser, { config, userId: approverId })
  const approverPage = await loginAs(approverContext, approverId, config)
  const approval = await p4.approveOverride(approverPage, { person: 'QA-E02', month: '2026-07', line: lineKey, override: overrideId }, { config, evidence: 'shot', evidenceKey: 'C-P4-E02-override-approved' })
  const application = await p4.applyOverride(proposerPage, {
    person: 'QA-E02', month: '2026-07', line: lineKey, override: overrideId,
    reason: 'DERIVED QA-only override lifecycle; source payroll remains unchanged.',
  }, { config, evidence: 'shot', evidenceKey: 'C-P4-E02-override-applied' })
  const after = await p4.readPayslip(proposerPage, { person: 'QA-E02', month: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'C-P4-E02-override-after' })
  const final = { ...base, distinctApproval: approval.json, application: application.json, after }
  writeFileSync(`${runDir}/data/c-p4-override-sod.json`, `${JSON.stringify(final, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(final, null, 2)}\n`)
} finally {
  if (approverContext) await closeContext(approverContext)
  await closeContext(proposerContext)
  await browser.close()
}

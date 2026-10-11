import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('P-11 close refuses a non-Phosphate QA database.')
const browser = await launchBrowser(config)
const proposer = await createContext(browser, { config, userId: 'U-104' })
const approver = await createContext(browser, { config, userId: 'U-140' })
function safeFailure(error: unknown) {
  const kind = error && typeof error === 'object' && 'kind' in error ? String((error as { kind?: unknown }).kind) : error instanceof Error ? error.name : 'UnknownError'
  const status = error && typeof error === 'object' && 'status' in error ? Number((error as { status?: unknown }).status) : undefined
  const payload = error && typeof error === 'object' && 'payload' in error ? (error as { payload?: unknown }).payload : null
  const data = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
  return { status: 'blocked', reason: `${kind}${status ? `_http_${status}` : ''}`, error_code: typeof data.code === 'string' ? data.code : 'unreported', message_ar: typeof data.messageAr === 'string' ? data.messageAr : typeof data.message_ar === 'string' ? data.message_ar : null }
}
try {
  const proposerPage = await loginAs(proposer, 'U-104', config)
  const approverPage = await loginAs(approver, 'U-140', config)
  const result: Record<string, unknown> = { period: '2026-07', scope: 'PHOSPHATE', proposer_role: 'payroll_accountant', approver_role: 'project_manager', proposal: null, approval: null, readback_status: null }
  try {
    const proposal = await p11.propose(proposerPage, { month: '2026-07', scope: 'الفوسفات' }, { config, evidence: 'none' })
    result.proposal = { status: 'proposed', http_status: proposal.status }
  } catch (error) {
    result.proposal = safeFailure(error)
  }
  if ((result.proposal as { status?: string }).status === 'proposed') {
    try {
      const approval = await p11.approve(approverPage, { month: '2026-07', scope: 'الفوسفات' }, { config, evidence: 'none' })
      result.approval = { status: 'closed', http_status: approval.status }
    } catch (error) {
      result.approval = safeFailure(error)
    }
  }
  if ((result.approval as { status?: string } | null)?.status === 'closed') {
    const readback = await p11.readReadiness(approverPage, { month: '2026-07', scope: 'الفوسفات' }, { config, evidence: 'none' })
    result.readback_status = readback.status
  }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/p11-close.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(proposer)
  await closeContext(approver)
  await browser.close()
}

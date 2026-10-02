import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s/tools/e2e/index.ts'
import { b2, p11, t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s/tools/e2e/actions/index.ts'

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-02-qp8-smoke'
const WORKTREE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s'
const QA = `${RUN}/scripts/qa-run.sh`
const STOP = `${RUN}/scripts/stop-rt-stack.sh`
const START = `${RUN}/scripts/start-rt-stack.sh`
const DB = 'tajwal_qa_e2e_qp8s'
const DATE = '2026-08-05'
const MONTH = '2026-08'
process.env.TAJWAL_E2E_RUN_DIR = RUN
const config = loadConfig()
const authConfig = { ...config, runDir: path.join(WORKTREE, '.e2e-artifacts') }

function query(sql: string): string {
  return execFileSync(QA, ['psql', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    cwd: WORKTREE, encoding: 'utf8',
  }).trim()
}

function opts(evidenceKey?: string, evidence: 'none' | 'shot' = 'none') {
  return evidence === 'none' ? { config, evidence } : { config, evidence, evidenceKey }
}

function snapshot(stage: string): void {
  const name = `tajwal_qa_e2e_qp8s_after_${stage}`
  execFileSync(QA, [STOP], { cwd: WORKTREE, stdio: 'inherit' })
  execFileSync(QA, ['--snapshot', name], { cwd: WORKTREE, stdio: 'inherit' })
  execFileSync(QA, [START], { cwd: WORKTREE, stdio: 'inherit' })
  process.stdout.write(`${JSON.stringify({ event: 'snapshot', name })}\n`)
}

async function main(): Promise<void> {
  if (config.expectedDb !== DB) throw new Error(`Expected isolated database ${DB}.`)
  const department = query(`SELECT name_ar FROM department WHERE code='CEM-D03'`)
  const site = query(`SELECT s.name_ar FROM department d JOIN site s ON s.id=d.site_id WHERE d.code='CEM-D03'`)
  const scope = query(`SELECT cc.code FROM commercial_contract cc JOIN client c ON c.id=cc.client_id
    WHERE c.code='CL-01' AND cc.valid_from<=DATE '${DATE}' AND (cc.valid_to IS NULL OR cc.valid_to>=DATE '${DATE}'
      ) ORDER BY cc.valid_from DESC LIMIT 1`)
  if (!department || !site || !scope) throw new Error('The client scope is incomplete.')

  const browser = await launchBrowser(config)
  const contexts: Awaited<ReturnType<typeof createContext>>[] = []
  const pageFor = async (userId: string) => {
    const context = await createContext(browser, { config: authConfig, userId })
    contexts.push(context)
    return loginAs(context, userId, authConfig, 'staff')
  }
  try {
    const preparer = await pageFor('U-121')
    const payroll = await pageFor('U-104')
    const strip = await t2.readApprovalStrip(preparer, { date: DATE, site, department }, opts())
    const readiness = await p11.readReadiness(payroll, { month: MONTH, scope: department }, opts())
    const targetRows = readiness.approvalBlockers.filter((row) => /(?:^|[^0-9])0?5\/0?8\/2026(?:[^0-9]|$)|(?:^|[^٠-٩])٠?٥\/٠?٨\/٢٠٢٦(?:[^٠-٩]|$)/.test(row.text))
    const invoice = await b2.previewInvoice(payroll, { contract: scope, period: MONTH }, opts('step8-b2-target-day-cleared', 'shot'))
    const approvalBlockers = invoice.blockers.filter((row) => row.kind === 'approval_chain_incomplete')
    const blockerSummary = approvalBlockers.map((row) => ({
      kind: row.kind,
      count: row.count ?? null,
      reason_counts: row.reason_counts ?? {},
    }))
    process.stdout.write(`${JSON.stringify({
      step: 8,
      finalStripStatus: strip.status,
      changedAfterApprovalDiffVisible: strip.changes.length > 0,
      p11TargetDayRows: targetRows.map((row) => ({ state: row.state, text: row.text })),
      p11TargetDayStillBlocked: targetRows.length > 0,
      b2ApprovalBlockers: blockerSummary,
      b2PreviewScreenshot: 'screenshots/step8-b2-target-day-cleared.png',
    })}\n`)
  } finally {
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
  if (process.env.SKIP_SNAPSHOT !== '1') snapshot('step_8')
}

main().catch((error) => {
  process.stderr.write(`${JSON.stringify({ event: 'step8-verification-failed', class: 'uncertain', summary: error instanceof Error ? error.message : String(error) })}\n`)
  process.exitCode = 1
})

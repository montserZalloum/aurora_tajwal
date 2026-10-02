import { execFileSync } from 'node:child_process'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/index.ts'
import { t2, c1, p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/actions/index.ts'

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8'
process.env.TAJWAL_E2E_RUN_DIR = RUN
const config = loadConfig()
const authConfig = { ...config, runDir: '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/.e2e-artifacts' }
const QA = `${RUN}/scripts/qa-run.sh`
const labels = execFileSync(QA, ['psql', '-X', '-q', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-c', "SELECT s.name_ar,d.name_ar FROM department d JOIN site s ON s.id=d.site_id WHERE d.code='CEM-D03'"], { encoding: 'utf8' }).trim().split('\t')
const [site, department] = labels
const browser = await launchBrowser(config)
const contexts: Awaited<ReturnType<typeof createContext>>[] = []
async function pageFor(id: string, realm: 'staff' | 'external' = 'staff') {
  const context = await createContext(browser, { config: authConfig, userId: id })
  contexts.push(context)
  return loginAs(context, id, authConfig, realm)
}
try {
  const prep = await pageFor('U-121')
  const client = await pageFor('p7-billing-review-cl-01', 'external')
  const payroll = await pageFor('U-104')
  const key = { date: '2026-08-03', department }
  const strip = await t2.readApprovalStrip(prep, { ...key, site }, { config, evidence: 'shot', evidenceKey: 'u1-verify-t2-path' })
  const history = await c1.readHistory(client, key, { config, evidence: 'shot', evidenceKey: 'u1-verify-c1-history' })
  const readiness = await p11.readReadiness(payroll, { month: '2026-08', scope: department }, { config, evidence: 'shot', evidenceKey: 'p11-per-sheet-readiness' })
  const stateCounts = Object.fromEntries([...new Set(readiness.approvalBlockers.map((row) => row.state))].map((state) => [state, readiness.approvalBlockers.filter((row) => row.state === state).length]))
  const u1DateRows = readiness.approvalBlockers.filter((row) => /03\/08\/2026|٣\/٨\/٢٠٢٦|٣\/٠٨\/٢٠٢٦/.test(row.text)).length
  console.log(JSON.stringify({ t2Status: strip.status, t2Path: strip.path, c1HistoryEntryCount: history.entries.length, p11Status: readiness.status, p11ApprovalBlockerCount: readiness.approvalBlockers.length, p11States: stateCounts, u1DateApprovalBlockerRows: u1DateRows }))
} finally {
  for (const context of contexts) await closeContext(context)
  await browser.close()
}

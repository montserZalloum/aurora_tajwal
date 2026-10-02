import { closeContext, createContext, launchBrowser, loadConfig, loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/index.ts'
import { t2, p11, b2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/actions/index.ts'
import { execFileSync } from 'node:child_process'

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8'
const WORKTREE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8'
process.env.TAJWAL_E2E_RUN_DIR = RUN
const config = loadConfig()
const authConfig = { ...config, runDir: `${WORKTREE}/.e2e-artifacts` }
const QA = `${RUN}/scripts/qa-run.sh`

function query(sql: string): string {
  return execFileSync(QA, ['psql', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { cwd: WORKTREE, encoding: 'utf8' }).trim()
}

async function main(): Promise<void> {
  const browser = await launchBrowser(config)
  const [site, department] = query(`SELECT s.name_ar || E'\t' || d.name_ar FROM department d JOIN site s ON s.id=d.site_id WHERE d.code='CEM-D03'`).split('\t')
  const contract = query(`SELECT cc.code FROM commercial_contract cc JOIN client c ON c.id=cc.client_id WHERE c.code='CL-01' AND cc.valid_from<=DATE '2026-08-01' AND (cc.valid_to IS NULL OR cc.valid_to>=DATE '2026-08-01') ORDER BY cc.valid_from DESC LIMIT 1`)
  const contexts: Awaited<ReturnType<typeof createContext>>[] = []
  const pageFor = async (id: string) => {
    const context = await createContext(browser, { config: authConfig, userId: id })
    contexts.push(context)
    return loginAs(context, id, authConfig)
  }
  try {
    const prep = await pageFor('U-121')
    const payroll = await pageFor('U-104')
    const strip = await t2.readApprovalStrip(prep, { date: '2026-08-05', site, department }, { config })
    const readiness = await p11.readReadiness(payroll, { month: '2026-08', scope: department }, { config })
    const preview = await b2.previewInvoice(payroll, { contract, period: '2026-08' }, { config })
    console.log(JSON.stringify({
      case: 'U6-readback',
      t2Status: strip.status,
      t2PathMentionsChanged: /تغيّر|تغير|اعتماد|مقفل/.test(strip.path + strip.changes),
      t2HasChangeText: strip.changes.length > 0,
      p11ApprovalRows: readiness.approvalBlockers.map(({ state, station, workerCount }) => ({ state, station, workerCount })),
      invoiceApprovalBlockers: preview.blockers.filter((row) => /approval_chain_incomplete|اعتماد الكشوف اليومية لم يكتمل/.test(`${row.kind ?? ''} ${row.message_ar ?? ''}`)).map((row) => ({ kind: row.kind ?? '', message: row.message_ar ?? '' })),
    }))
  } finally {
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.stack ?? error.message : String(error)); process.exitCode = 1 })

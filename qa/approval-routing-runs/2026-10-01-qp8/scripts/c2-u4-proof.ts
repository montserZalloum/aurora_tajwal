import { execFileSync } from 'node:child_process'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/index.ts'
import { a14, b1, p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/actions/index.ts'

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8'
const WORKTREE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8'
process.env.TAJWAL_E2E_RUN_DIR = RUN
const config = loadConfig()
const authConfig = { ...config, runDir: `${WORKTREE}/.e2e-artifacts` }
const QA = `${RUN}/scripts/qa-run.sh`

function query(sql: string): string {
  return execFileSync(QA, ['psql', '-X', '-q', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    cwd: WORKTREE, encoding: 'utf8',
  }).trim()
}

async function main(): Promise<void> {
  if (config.expectedDb !== 'tajwal_qa_e2e_qp8') throw new Error('Guarded QP8 database required.')
  const browser = await launchBrowser(config)
  const contexts: Awaited<ReturnType<typeof createContext>>[] = []
  const pageFor = async (id: string) => {
    const context = await createContext(browser, { config: authConfig, userId: id })
    contexts.push(context)
    return loginAs(context, id, authConfig)
  }

  try {
    const setupReadback = query(`SELECT
      (SELECT count(*) FROM daily_sheet ds JOIN department d ON d.id=ds.department_id WHERE d.code='QP8-C2-NC-DEPT' AND ds.sheet_date=DATE '2026-08-03')::text || E'\\t' ||
      (SELECT count(*) FROM attendance_record ar WHERE ar.department_id=(SELECT id FROM department WHERE code='QP8-C2-NC-DEPT') AND ar.entry_date=DATE '2026-08-03')::text || E'\\t' ||
      (SELECT count(*) FROM employment_contract ec WHERE ec.department_id=(SELECT id FROM department WHERE code='QP8-C2-NC-DEPT') AND ec.effective_from<=DATE '2026-08-03' AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '2026-08-03'))::text || E'\\t' ||
      (SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id JOIN department d ON d.id=ds.department_id WHERE d.code='QP8-C2-NC-DEPT' AND ds.sheet_date=DATE '2026-08-03')::text`)
    console.log(JSON.stringify({ case: 'U4 guarded read-back', columns: ['dailySheets', 'attendanceRows', 'employmentContracts', 'approvalInstances'], values: setupReadback.split('\t').map(Number) }))
    const admin = await pageFor('U-152')
    const noChain = await a14.readClientsWithoutChain(admin, {}, { config, evidence: 'shot', evidenceKey: 'c2-u4-a14-no-chain-list' })
    const hasClient = noChain.rows.some((row) => row.text.includes('عميل QP8 C2 بلا سلسلة'))
    if (!hasClient) throw new Error('A-14 no-chain list does not include the DERIVED U4 client.')

    const payroll = await pageFor('U-104')
    const closeBlockerReads: Promise<{ status: number; body: unknown }>[] = []
    payroll.on('response', (response) => {
      if (!response.url().includes('/close-blockers')) return
      closeBlockerReads.push(response.json()
        .then((body) => ({ status: response.status(), body }))
        .catch(() => ({ status: response.status(), body: null })))
    })
    const readiness = await p11.readReadiness(payroll, { month: '2026-08', scope: 'قسم QP8 C2 بلا سلسلة' }, { config, evidence: 'shot', evidenceKey: 'c2-u4-p11-no-chain' })
    const noChainDays = readiness.approvalBlockers.filter((row) => row.state === 'no_chain')
    const closeBlockerBodies = await Promise.all(closeBlockerReads)
    console.log(JSON.stringify({ p11Status: readiness.status, approvalRows: readiness.approvalBlockers.map((row) => ({ state: row.state, station: row.station, workerCount: row.workerCount })), blockerRows: readiness.blockers.length }))
    console.log(JSON.stringify({ case: 'U4 P-11 close-blockers API', reads: closeBlockerBodies }))

    const billing = await b1.runBilling(payroll, { contract: 'QP8C2-NC-2026', period: '2026-08' }, { config, evidence: 'shot', evidenceKey: 'c2-u4-b1-no-chain' })
    console.log(JSON.stringify({
      case: 'U4 proof',
      a14ClientListed: hasClient,
      a14NoChainCount: noChain.count,
      p11: { status: readiness.status, noChainDays: noChainDays.length, dayState: noChainDays[0]?.state },
      b1: { approvalIncomplete: billing.approval_incomplete, summary: billing.summary },
    }))
  } finally {
    for (const context of contexts) await closeContext(context)
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error))
  process.exitCode = 1
})

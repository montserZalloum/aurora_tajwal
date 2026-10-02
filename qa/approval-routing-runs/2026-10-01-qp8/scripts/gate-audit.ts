import { execFileSync } from 'node:child_process'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/index.ts'
import { p2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8/tools/e2e/actions/index.ts'

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8'
const WORKTREE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8'
const QA = `${RUN}/scripts/qa-run.sh`
const STOP = `${RUN}/scripts/stop-rt-stack.sh`
const START = `${RUN}/scripts/start-rt-stack.sh`
process.env.TAJWAL_E2E_RUN_DIR = RUN
const config = loadConfig()
const authConfig = { ...config, runDir: `${WORKTREE}/.e2e-artifacts` }

function query(sql: string): string {
  return execFileSync(QA, ['psql', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { cwd: WORKTREE, encoding: 'utf8' }).trim()
}
function snapshot(): void {
  const name = 'tajwal_qa_e2e_qp8_after_lane_c_gate_audit'
  if (query(`SELECT count(*) FROM pg_database WHERE datname='${name}'`) !== '0') return
  execFileSync(QA, [STOP], { cwd: WORKTREE, stdio: 'inherit' })
  execFileSync(QA, ['--snapshot', name], { cwd: WORKTREE, stdio: 'inherit' })
  execFileSync(QA, [START], { cwd: WORKTREE, stdio: 'inherit' })
}

async function main(): Promise<void> {
  const department = query(`SELECT name_ar FROM department WHERE code='CEM-D03'`)
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config: authConfig, userId: 'U-104' })
  try {
    const payroll = await loginAs(context, 'U-104', authConfig)
    const run = await p2.runPayroll(payroll, { month: '2026-08', scope: department, stage: 'audit' }, { config, evidence: 'shot', evidenceKey: 'gate-audit-run' })
    console.log(JSON.stringify({ case: 'gates', decision: 'audit-run', status: run.status.trim(), blockerCount: run.halts.length }))
    snapshot()
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.stack ?? error.message : String(error)); process.exitCode = 1 })

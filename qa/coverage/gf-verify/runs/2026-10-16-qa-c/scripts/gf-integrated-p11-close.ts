import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p11 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_code' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'Integrated CEMO P-11 close requires the guarded gfvc July world on ports 3743/4943.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { id: string; name: string } }
}
const p10Report = JSON.parse(readFileSync(path.join(config.runDir, 'data/gf-integrated-p10-file-and-p11-readiness.json'), 'utf8')) as {
  database: string
  fileReadback: { file: { id: string; channel: string; scopeRef: string; instructionCount: number; status: string }; filedInstructions: number; allRunInstructions: number }
  readiness: { status: string; blockers: unknown[]; proposeEnabled: boolean }
  guard: { runStatus: string; runKind: string; frozen: boolean; settlements: number; instructions: number }
}
if (p10Report.database !== config.expectedDb || p10Report.fileReadback.file.channel !== 'cash'
  || p10Report.fileReadback.file.instructionCount !== 14 || p10Report.fileReadback.filedInstructions !== 14
  || p10Report.fileReadback.allRunInstructions !== 14 || p10Report.fileReadback.file.status !== 'generated'
  || p10Report.readiness.status !== 'مفتوح' || p10Report.readiness.blockers.length !== 0 || !p10Report.readiness.proposeEnabled
  || p10Report.guard.runKind !== 'payment' || p10Report.guard.runStatus !== 'frozen' || !p10Report.guard.frozen
  || p10Report.guard.settlements !== 14 || p10Report.guard.instructions !== 14) {
  throw new HarnessError('CONFIGURATION', `P-11 close guard refused: payment/file/readiness preconditions differ: ${JSON.stringify(p10Report)}.`)
}
const departmentId = world.scope.department.id.replaceAll("'", "''")
const paymentRunId = JSON.parse(readFileSync(path.join(config.runDir, 'data/gf-integrated-p2-frozen-payment.json'), 'utf8')).after.run.id as string
const fileId = p10Report.fileReadback.file.id
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'periodStatus',ap.status,'snapshotRunId',ap.snapshot_run_id,
    'dailySheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=ap.department_id AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01'),
    'approvedSheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=ap.department_id AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND ds.status='supervisor_signed'),
    'run',json_build_object('id',r.id,'kind',r.version_kind,'status',r.status,'frozen',r.frozen),
    'file',json_build_object('id',f.id,'channel',f.channel,'instructionCount',f.instruction_count,'status',f.status),
    'settlements',(SELECT count(*) FROM settlement s WHERE s.period_ref='2026-07' AND s.payslip_ids && (SELECT array_agg(ps.id) FROM payslip ps WHERE ps.payroll_run_id=r.id)),
    'normalFiledInstructions',(SELECT count(*) FROM payment_instruction pi WHERE pi.payment_file_id=f.id AND pi.status='normal'))::text
    FROM accounting_period ap JOIN payroll_run r ON r.accounting_period_id=ap.id AND r.id='${paymentRunId.replaceAll("'", "''")}'
    JOIN payment_file f ON f.id='${fileId.replaceAll("'", "''")}'
   WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-07'
`, { name: 'integrated-cemo-p11-close-before-guard', config })
const before = JSON.parse(beforeRaw.result.trim()) as { database: string; periodStatus: string; snapshotRunId: string | null; approvedSheets: number; dailySheets: number;
  run: { id: string; kind: string; status: string; frozen: boolean }; file: { id: string; channel: string; instructionCount: number; status: string }; settlements: number; normalFiledInstructions: number }
if (before.database !== config.expectedDb || before.periodStatus !== 'open' || before.dailySheets !== 31 || before.approvedSheets !== 31
  || before.run.kind !== 'payment' || before.run.status !== 'frozen' || before.run.frozen !== true
  || before.file.channel !== 'cash' || before.file.instructionCount !== 14 || before.file.status !== 'generated'
  || before.settlements !== 14 || before.normalFiledInstructions !== 14) {
  throw new HarnessError('DATABASE_GUARD', `P-11 close SQL guard refused: ${JSON.stringify(before)}.`)
}

const browser = await launchBrowser(config)
const proposerContext = await createContext(browser, { config, userId: 'U-104' })
const approverContext = await createContext(browser, { config, userId: 'U-140' })
let proposal: Record<string, unknown> | null = null
let approval: Record<string, unknown> | null = null
let afterUi: Record<string, unknown> | null = null
let actionError: string | null = null
try {
  const proposer = await loginAs(proposerContext, 'U-104', config)
  const approver = await loginAs(approverContext, 'U-140', config)
  try {
    proposal = await p11.propose(proposer, { month: '2026-07', scope: world.scope.department.name }, {
      config, evidence: 'shot', evidenceKey: 'integrated-p11-cemo-close-proposed',
    }) as unknown as Record<string, unknown>
    const payload = proposal.json as Record<string, unknown> | undefined
    if (payload?.status !== 'proposed') throw new HarnessError('AUTOMATION', `P-11 proposal did not return proposed status: ${JSON.stringify(proposal)}.`)
    approval = await p11.approve(approver, { month: '2026-07', scope: world.scope.department.name }, {
      config, evidence: 'shot', evidenceKey: 'integrated-p11-cemo-close-approved',
    }) as unknown as Record<string, unknown>
    const approved = approval.json as Record<string, unknown> | undefined
    if (approved?.status !== 'closed') throw new HarnessError('AUTOMATION', `P-11 close approval did not return closed status: ${JSON.stringify(approval)}.`)
    afterUi = await p11.readReadiness(approver, { month: '2026-07', scope: world.scope.department.name }, { config, evidence: 'none' }) as Record<string, unknown>
  } catch (caught) {
    actionError = caught instanceof Error ? `${caught.name}: ${caught.message}` : String(caught)
  }
} finally {
  await closeContext(proposerContext)
  await closeContext(approverContext)
  await browser.close()
}
const afterRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'status',ap.status,'snapshotRunId',snapshot_run_id,
    'proposer',proposed_by,'approver',approved_by,'reopenedCount',reopened_count,
    'run',json_build_object('id',r.id,'kind',r.version_kind,'status',r.status,'frozen',r.frozen))::text
    FROM accounting_period ap LEFT JOIN payroll_run r ON r.id=ap.snapshot_run_id
   WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-07'
`, { name: 'integrated-cemo-p11-close-after-readback', config })
const after = JSON.parse(afterRaw.result.trim()) as { database: string; status: string; snapshotRunId: string | null; proposer: string | null; approver: string | null; reopenedCount: number; run: { id: string | null; kind: string | null; status: string | null; frozen: boolean | null } }
if (after.database !== config.expectedDb || !['open', 'proposed', 'closed'].includes(after.status)) {
  throw new HarnessError('DATABASE', `P-11 close readback escaped the guarded period: ${JSON.stringify(after)}.`)
}
const report = { database: config.expectedDb, period: '2026-07', scope: world.scope.department, proposer: 'U-104 / payroll accountant', approver: 'U-140 / project manager',
  before, proposal, approval, afterUi, actionError, after, pass: after.status === 'closed' && after.snapshotRunId === paymentRunId && after.run?.frozen === true
    && after.proposer !== after.approver && after.proposer !== null && after.approver !== null,
  sqlEvidence: [beforeRaw.path, afterRaw.path] }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/gf-integrated-p11-close.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(report)}\n`)

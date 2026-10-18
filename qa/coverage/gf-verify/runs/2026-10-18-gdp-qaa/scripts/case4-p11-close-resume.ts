import { readFileSync } from 'node:fs'
import { p10, p11 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { openActor, saveData, saveShot, startTrace, stopSanitizedTrace } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new HarnessError('CONFIGURATION', 'Case 4 P-11 requires the guarded qaa database.')
const world = JSON.parse(readFileSync(`${config.worktree}/qa/coverage/2026-05/golden/runs/2026-10-14-run-01/system/world.json`, 'utf8')) as {
  scope: { department: { id: string; nameAr: string } }
}
const scopeId = world.scope.department.id.replaceAll("'", "''")
const beforeRaw = readonlyQuery(`
  WITH latest AS (
    SELECT r.id,r.status,r.version_kind,r.frozen FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id='${scopeId}' AND ap.year_month='2026-05' AND r.version_kind='payment'
     ORDER BY r.started_at DESC LIMIT 1
  ), latest_slips AS (SELECT ps.id FROM payslip ps JOIN latest l ON l.id=ps.payroll_run_id), latest_file AS (
    SELECT f.id,f.channel,f.scope_ref,f.status,f.instruction_count,f.total FROM payment_file f
     WHERE f.scope_ref='2026-05' AND f.channel='cash' ORDER BY f.generated_at DESC LIMIT 1
  )
  SELECT json_build_object('database',current_database(),
    'periodStatus',(SELECT status FROM accounting_period WHERE department_id='${scopeId}' AND year_month='2026-05'),
    'run',(SELECT json_build_object('status',status,'kind',version_kind,'frozen',frozen) FROM latest),
    'settlements',(SELECT count(DISTINCT s.id)::int FROM settlement s WHERE s.period_ref='2026-05' AND s.payslip_ids && (SELECT array_agg(id) FROM latest_slips)),
    'instructions',(SELECT count(DISTINCT pi.id)::int FROM payment_instruction pi JOIN settlement s ON s.id=pi.settlement_id
      WHERE s.period_ref='2026-05' AND s.payslip_ids && (SELECT array_agg(id) FROM latest_slips)),
    'file',(SELECT json_build_object('channel',channel,'scopeRef',scope_ref,'status',status,'instructionCount',instruction_count,'total',total::text) FROM latest_file),
    'filedInstructions',(SELECT count(DISTINCT pi.id)::int FROM payment_instruction pi JOIN settlement s ON s.id=pi.settlement_id
      WHERE s.period_ref='2026-05' AND s.payslip_ids && (SELECT array_agg(id) FROM latest_slips)
       AND pi.payment_file_id=(SELECT id FROM latest_file) AND pi.status='normal'))::text
`, { name: 'case4-p11-resume-before-guard', config })
const before = JSON.parse(beforeRaw.result.trim()) as Record<string, any>
if (before.database !== config.expectedDb || before.periodStatus !== 'open' || before.run?.status !== 'frozen'
  || before.run?.kind !== 'payment' || before.run?.frozen !== true || Number(before.settlements) !== 14
  || Number(before.instructions) !== 14 || before.file?.channel !== 'cash' || before.file?.status !== 'generated'
  || Number(before.file?.instructionCount) !== 14 || Number(before.filedInstructions) !== 14) {
  throw new HarnessError('DATABASE_GUARD', 'P-11 requires an open period, current frozen payment run, 14 settlements, and a generated 14-instruction cash file.')
}

const browser = await launchBrowser(config)
const payroll = await openActor(browser, 'QA-GDPA-PAYROLL', readFileSync('/tmp/gdpa-role-password-qa-lane-a', 'utf8').trim())
let approver: Awaited<ReturnType<typeof openActor>> | null = null
let readinessBefore: Record<string, any> = {}
let proposal: Record<string, any> = {}
let approval: Record<string, any> = {}
let readinessAfter: Record<string, any> = {}
let payrollTrace: string | null = null
let approverTrace: string | null = null
const screenshots: string[] = []
try {
  await startTrace(payroll.context, 'GDP QA A case 4 P-10 masked readback and P-11 close proposal')
  const fileRows = await p10.readInstructions(payroll.page, { scope: '2026-05', channel: 'cash' }, { config })
  if (fileRows.rows.length !== 14) throw new HarnessError('DATABASE_GUARD', 'P-10 UI does not show the 14 filed cash instructions.')
  screenshots.push(await saveShot(payroll.page, 'D13', 'case4-p10-may-cash-file-generated'))
  readinessBefore = await p11.readReadiness(payroll.page, { month: '2026-05', scope: world.scope.department.nameAr }, { config }) as unknown as Record<string, any>
  if (readinessBefore.proposeEnabled !== true || readinessBefore.blockers.length !== 0 || readinessBefore.approvalBlockers.length !== 0) {
    throw new HarnessError('ENVIRONMENT', `P-11 readiness has blockers before propose: ${JSON.stringify({ status: readinessBefore.status,
      blockers: readinessBefore.blockers, approvalBlockers: readinessBefore.approvalBlockers, workflow: readinessBefore.workflow })}.`)
  }
  proposal = await p11.propose(payroll.page, { month: '2026-05', scope: world.scope.department.nameAr }, { config, evidence: 'none' }) as unknown as Record<string, any>
  if (proposal.json?.status !== 'proposed') throw new HarnessError('AUTOMATION', 'P-11 close proposal did not return proposed status.')
  screenshots.push(await saveShot(payroll.page, 'D13', 'case4-p11-close-proposed'))

  approver = await openActor(browser, 'U-140')
  await startTrace(approver.context, 'GDP QA A case 4 P-11 distinct project-manager close approval')
  approval = await p11.approve(approver.page, { month: '2026-05', scope: world.scope.department.nameAr }, { config, evidence: 'none' }) as unknown as Record<string, any>
  if (approval.json?.status !== 'closed') throw new HarnessError('AUTOMATION', 'P-11 close approval did not return closed status.')
  screenshots.push(await saveShot(approver.page, 'D13', 'case4-p11-close-approved-distinct-user'))
  readinessAfter = await p11.readReadiness(approver.page, { month: '2026-05', scope: world.scope.department.nameAr }, { config }) as unknown as Record<string, any>
} finally {
  payrollTrace = await stopSanitizedTrace(payroll.context, 'case4-p11-proposal-payroll.zip')
  if (approver) approverTrace = await stopSanitizedTrace(approver.context, 'case4-p11-approval-distinct-user.zip')
  await closeContext(payroll.context)
  if (approver) await closeContext(approver.context)
  await browser.close()
}

const afterRaw = readonlyQuery(`
  WITH latest AS (SELECT r.id,r.frozen FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
    WHERE ap.department_id='${scopeId}' AND ap.year_month='2026-05' AND r.version_kind='payment' ORDER BY r.started_at DESC LIMIT 1),
  latest_slips AS (SELECT ps.id FROM payslip ps JOIN latest l ON l.id=ps.payroll_run_id)
  SELECT json_build_object('database',current_database(),'periodStatus',ap.status,
    'snapshotMatchesLatestPayment',ap.snapshot_run_id=(SELECT id FROM latest),
    'distinctProposerApprover',ap.proposed_by IS NOT NULL AND ap.approved_by IS NOT NULL AND ap.proposed_by<>ap.approved_by,
    'frozenPaymentRun',(SELECT frozen FROM latest),
    'settlements',(SELECT count(DISTINCT s.id)::int FROM settlement s WHERE s.period_ref='2026-05' AND s.payslip_ids && (SELECT array_agg(id) FROM latest_slips)),
    'filedInstructions',(SELECT count(DISTINCT pi.id)::int FROM payment_instruction pi JOIN settlement s ON s.id=pi.settlement_id
      WHERE s.period_ref='2026-05' AND s.payslip_ids && (SELECT array_agg(id) FROM latest_slips) AND pi.status='normal'))::text
    FROM accounting_period ap WHERE ap.department_id='${scopeId}' AND ap.year_month='2026-05'
`, { name: 'case4-p11-close-final-readback', config })
const after = JSON.parse(afterRaw.result.trim()) as Record<string, any>
const pass = after.database === config.expectedDb && after.periodStatus === 'closed' && after.snapshotMatchesLatestPayment === true
  && after.distinctProposerApprover === true && after.frozenPaymentRun === true && Number(after.settlements) === 14
  && Number(after.filedInstructions) === 14
const report = { case: 4, alias: 'D06', derived: true, period: '2026-05', proposer: 'QA-GDPA-PAYROLL', approver: 'U-140 distinct project-manager',
  before: { periodStatus: before.periodStatus, paymentRun: before.run, settlements: before.settlements, instructions: before.instructions,
    file: before.file, filedInstructions: before.filedInstructions },
  p11Before: { status: readinessBefore.status, blockerCount: readinessBefore.blockers.length,
    approvalBlockerCount: readinessBefore.approvalBlockers.length, proposeEnabled: readinessBefore.proposeEnabled },
  proposal: { httpStatus: proposal.status, status: proposal.json?.status }, approval: { httpStatus: approval.status, status: approval.json?.status },
  p11After: { status: readinessAfter.status, proposeEnabled: readinessAfter.proposeEnabled, approveEnabled: readinessAfter.approveEnabled },
  final: after, screenshots, traces: { payroll: payrollTrace, approver: approverTrace }, sqlEvidence: [beforeRaw.path, afterRaw.path],
  verdict: pass ? 'PASS' : 'FAIL', classification: pass ? null : 'product' }
saveData('case4-p10-p11-close', report)
process.stdout.write(`${JSON.stringify({ verdict: report.verdict, p11Before: report.p11Before, proposal: report.proposal,
  approval: report.approval, final: report.final, traces: report.traces })}\n`)
if (!pass) throw new HarnessError('DATABASE', 'P-11 did not close May against the current frozen payment run with a distinct approver.')

import { readFileSync } from 'node:fs'
import { p10, p11 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { executePsql } from '../../../../../../tools/e2e/db.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { openActor, saveData, saveShot, scopeFor, startTrace, stopSanitizedTrace } from './gdpa-helpers.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp') throw new HarnessError('CONFIGURATION', 'Case 4 P-10/P-11 requires the guarded qaa database.')
const sourceDir = `${config.worktree}/qa/coverage/2026-05/golden/runs/2026-10-14-run-01`
const world = JSON.parse(readFileSync(`${sourceDir}/system/world.json`, 'utf8')) as {
  scope: { department: { id: string; nameAr: string } }
  persons: Array<{ alias: string; jobNumber: string }>
}
const scope = world.scope.department
const aliases = world.persons.map((person) => `WHEN '${person.jobNumber.replaceAll("'", "''")}' THEN '${person.alias}'`).join(' ')
const guardRaw = readonlyQuery(`
  WITH latest AS (
    SELECT r.id,r.status,r.version_kind,r.frozen FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id='${scope.id}' AND ap.year_month='2026-05' AND r.version_kind='payment'
     ORDER BY r.started_at DESC LIMIT 1
  ), latest_slips AS (SELECT ps.id FROM payslip ps JOIN latest l ON l.id=ps.payroll_run_id)
  SELECT json_build_object('database',current_database(),
    'periodStatus',(SELECT status FROM accounting_period WHERE department_id='${scope.id}' AND year_month='2026-05'),
    'run',(SELECT json_build_object('status',status,'kind',version_kind,'frozen',frozen) FROM latest),
    'settlements',(SELECT count(DISTINCT s.id)::int FROM settlement s WHERE s.period_ref='2026-05' AND s.payslip_ids && (SELECT array_agg(id) FROM latest_slips)),
    'instructions',(SELECT count(DISTINCT pi.id)::int FROM payment_instruction pi JOIN settlement s ON s.id=pi.settlement_id
      WHERE s.period_ref='2026-05' AND s.payslip_ids && (SELECT array_agg(id) FROM latest_slips)),
    'incompleteCashInstructions',(SELECT count(DISTINCT pi.id)::int FROM payment_instruction pi JOIN settlement s ON s.id=pi.settlement_id
      WHERE s.period_ref='2026-05' AND s.payslip_ids && (SELECT array_agg(id) FROM latest_slips)
        AND pi.channel='cash' AND pi.status='incomplete'),
    'paymentFiles',(SELECT count(*)::int FROM payment_file f WHERE f.scope_ref LIKE '%2026-05%'))::text
`, { name: 'case4-p10-before-file-guard', config })
const guard = JSON.parse(guardRaw.result.trim()) as Record<string, any>
if (guard.database !== config.expectedDb || guard.periodStatus !== 'open' || guard.run?.status !== 'frozen'
  || guard.run?.kind !== 'payment' || guard.run?.frozen !== true || Number(guard.settlements) !== 14
  || Number(guard.instructions) !== 14 || Number(guard.incompleteCashInstructions) !== 14) {
  throw new HarnessError('DATABASE_GUARD', 'P-10 requires 14 cash instructions against the current frozen May payment run.')
}
const instructionQuery = `
  BEGIN READ ONLY;
  WITH latest AS (SELECT r.id FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
    WHERE ap.department_id='${scope.id}' AND ap.year_month='2026-05' AND r.version_kind='payment'
    ORDER BY r.started_at DESC LIMIT 1), latest_slips AS (SELECT ps.id FROM payslip ps JOIN latest l ON l.id=ps.payroll_run_id)
  SELECT CASE p.master_job_number ${aliases} ELSE 'unmapped' END || E'\\t' || pi.id
    FROM payment_instruction pi JOIN settlement s ON s.id=pi.settlement_id JOIN person p ON p.id=s.person_id
   WHERE s.period_ref='2026-05' AND s.payslip_ids && (SELECT array_agg(id) FROM latest_slips)
     AND pi.channel='cash' AND pi.status='incomplete' ORDER BY p.master_job_number;
  ROLLBACK;
`
const instructionOutput = executePsql(config, instructionQuery, { applicationName: 'gdpa-p10-instruction-selection' })
const instructions = instructionOutput.split(/\r?\n/).filter(Boolean).map((line) => {
  const [alias, id] = line.split('\t')
  return { alias: alias ?? '', id: id ?? '' }
})
if (instructions.length !== 14 || instructions.some((row) => !row.id || row.alias === 'unmapped')) throw new HarnessError('DATABASE_GUARD', 'P-10 did not resolve exactly 14 instructions to Golden aliases.')
const cashierOutput = executePsql(config, `BEGIN READ ONLY; SELECT id FROM user_account WHERE login='QA-GDPA-PAYROLL' AND status='active' LIMIT 1; ROLLBACK;`, {
  applicationName: 'gdpa-p10-cashier-lookup',
})
const cashierId = cashierOutput.trim()
if (!cashierId) throw new HarnessError('DATABASE_GUARD', 'The active QA payroll cashier account was not found.')

const payrollPassword = readFileSync('/tmp/gdpa-role-password-qa-lane-a', 'utf8').trim()
const browser = await launchBrowser(config)
const payroll = await openActor(browser, 'QA-GDPA-PAYROLL', payrollPassword)
let approver: Awaited<ReturnType<typeof openActor>> | null = null
let fileResult: Record<string, any> = {}
let readinessBefore: Record<string, any> = {}
let proposal: Record<string, any> = {}
let approval: Record<string, any> = {}
let readinessAfter: Record<string, any> = {}
let fileSql: { path: string; result: string } = { path: '', result: '' }
let fileReadback: Record<string, any> = {}
let payrollTrace: string | null = null
let approverTrace: string | null = null
let screenshots: string[] = []
let channelUpdates: Array<Record<string, any>> = []
try {
  await startTrace(payroll.context, 'GDP QA A case 4 P-10 cash file and P-11 payroll close proposal')
  const beforeRows = await p10.readInstructions(payroll.page, { scope: '2026-05', channel: 'cash' }, { config })
  if (beforeRows.rows.length !== 14) throw new HarnessError('DATABASE_GUARD', 'P-10 UI does not show exactly 14 cash instructions.')
  for (const instruction of instructions) {
    const result = await p10.fillChannelData(payroll.page, { scope: '2026-05', channel: 'cash', instruction: instruction.id,
      fields: { voucher_no: `GDPA-QA-2026-05-${instruction.alias}`, cashier_id: cashierId,
        signature_key: `GDPA-NOT-REAL-SIGNATURE-${instruction.alias}` } }, { config }) as unknown as Record<string, any>
    channelUpdates.push({ alias: instruction.alias, httpStatus: result.status })
  }
  const afterRows = await p10.readInstructions(payroll.page, { scope: '2026-05', channel: 'cash' }, { config })
  const allReady = afterRows.rows.length === 14 && afterRows.rows.every((row) => Object.values(row).some((value) => /مكتمل|جاهز|معبأ/.test(String(value))))
  fileResult = await p10.generateFile(payroll.page, { scope: '2026-05', channel: 'cash' }, {
    config, evidence: 'shot', evidenceKey: 'case4-p10-may-cash-file-generated' }) as unknown as Record<string, any>
  screenshots.push('screenshots/case4-p10-may-cash-file-generated.png')
  const fileId = String(fileResult.json?.file_id ?? fileResult.json?.id ?? '')
  if (!allReady || !fileId) throw new HarnessError('AUTOMATION', 'P-10 did not complete all channel rows or return the cash file key.')
  fileSql = readonlyQuery(`
    SELECT json_build_object('channel',f.channel,'scopeRef',f.scope_ref,'instructionCount',f.instruction_count,
      'total',f.total::text,'status',f.status,
      'filedInstructions',(SELECT count(*)::int FROM payment_instruction pi WHERE pi.payment_file_id=f.id AND pi.status='normal'),
      'allRunInstructions',(SELECT count(DISTINCT pi.id)::int FROM payment_instruction pi JOIN settlement s ON s.id=pi.settlement_id
        WHERE s.period_ref='2026-05' AND s.payslip_ids && (SELECT array_agg(ps.id) FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id
          JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id='${scope.id}' AND ap.year_month='2026-05' AND r.version_kind='payment' AND r.frozen=true)))::text
      FROM payment_file f WHERE f.id='${fileId.replaceAll("'", "''")}'
  `, { name: 'case4-p10-file-readback', config })
  fileReadback = JSON.parse(fileSql.result.trim()) as Record<string, any>
  if (fileReadback.channel !== 'cash' || fileReadback.status !== 'generated' || Number(fileReadback.instructionCount) !== 14
    || Number(fileReadback.filedInstructions) !== 14 || Number(fileReadback.allRunInstructions) !== 14) {
    throw new HarnessError('DATABASE', 'P-10 generated cash-file readback differs from all 14 settled instructions.')
  }
  readinessBefore = await p11.readReadiness(payroll.page, { month: '2026-05', scope: scope.nameAr }, {
    config, evidence: 'shot', evidenceKey: 'case4-p11-readiness-before-proposal' }) as unknown as Record<string, any>
  screenshots.push('screenshots/case4-p11-readiness-before-proposal.png')
  if (readinessBefore.proposeEnabled !== true || readinessBefore.blockers.length !== 0 || readinessBefore.approvalBlockers.length !== 0) {
    throw new HarnessError('ENVIRONMENT', `P-11 readiness has blockers before propose: ${JSON.stringify({
      status: readinessBefore.status, blockers: readinessBefore.blockers, approvalBlockers: readinessBefore.approvalBlockers,
      paymentRun: readinessBefore.paymentRun, workflow: readinessBefore.workflow })}.`)
  }
  proposal = await p11.propose(payroll.page, { month: '2026-05', scope: scope.nameAr }, {
    config, evidence: 'shot', evidenceKey: 'case4-p11-close-proposed' }) as unknown as Record<string, any>
  screenshots.push('screenshots/case4-p11-close-proposed.png')
  if (proposal.json?.status !== 'proposed') throw new HarnessError('AUTOMATION', 'P-11 close proposal did not return proposed status.')
  approver = await openActor(browser, 'U-140')
  await startTrace(approver.context, 'GDP QA A case 4 P-11 distinct project-manager close approval')
  approval = await p11.approve(approver.page, { month: '2026-05', scope: scope.nameAr }, {
    config, evidence: 'shot', evidenceKey: 'case4-p11-close-approved-distinct-user' }) as unknown as Record<string, any>
  screenshots.push('screenshots/case4-p11-close-approved-distinct-user.png')
  if (approval.json?.status !== 'closed') throw new HarnessError('AUTOMATION', 'P-11 close approval did not return closed status.')
  readinessAfter = await p11.readReadiness(approver.page, { month: '2026-05', scope: scope.nameAr }, { config }) as unknown as Record<string, any>
} finally {
  payrollTrace = await stopSanitizedTrace(payroll.context, 'case4-p10-p11-payroll.zip')
  if (approver) approverTrace = await stopSanitizedTrace(approver.context, 'case4-p11-distinct-approver.zip')
  await closeContext(payroll.context)
  if (approver) await closeContext(approver.context)
  await browser.close()
}
const afterSql = readonlyQuery(`
  WITH latest AS (SELECT r.id FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
    WHERE ap.department_id='${scope.id}' AND ap.year_month='2026-05' AND r.version_kind='payment' ORDER BY r.started_at DESC LIMIT 1)
  SELECT json_build_object('database',current_database(),'periodStatus',ap.status,
    'snapshotMatchesLatestPayment',ap.snapshot_run_id=(SELECT id FROM latest),
    'distinctProposerApprover',ap.proposed_by IS NOT NULL AND ap.approved_by IS NOT NULL AND ap.proposed_by<>ap.approved_by,
    'hasProposer',ap.proposed_by IS NOT NULL,'hasApprover',ap.approved_by IS NOT NULL,
    'frozenPaymentRun',(SELECT r.frozen FROM payroll_run r JOIN latest l ON l.id=r.id),
    'settlementCount',(SELECT count(DISTINCT s.id)::int FROM settlement s WHERE s.period_ref='2026-05'
      AND s.payslip_ids && (SELECT array_agg(ps.id) FROM payslip ps JOIN latest l ON l.id=ps.payroll_run_id)))::text
    FROM accounting_period ap WHERE ap.department_id='${scope.id}' AND ap.year_month='2026-05'
`, { name: 'case4-p11-close-final-readback', config })
const after = JSON.parse(afterSql.result.trim()) as Record<string, any>
const pass = after.database === config.expectedDb && after.periodStatus === 'closed' && after.snapshotMatchesLatestPayment === true
  && after.distinctProposerApprover === true && after.frozenPaymentRun === true && Number(after.settlementCount) === 14
const report = { case: 4, alias: 'D06', derived: true, period: '2026-05', actor: 'QA-GDPA-PAYROLL proposer; U-140 distinct project-manager approver',
  guard, instructionCount: instructions.length, channelUpdates: channelUpdates.map(({ alias, httpStatus }) => ({ alias, httpStatus })),
  file: { channel: fileReadback.channel, instructionCount: fileReadback.instructionCount, total: fileReadback.total,
    status: fileReadback.status, filedInstructions: fileReadback.filedInstructions },
  p11Before: { status: readinessBefore.status, blockerCount: readinessBefore.blockers.length,
    approvalBlockerCount: readinessBefore.approvalBlockers.length, proposeEnabled: readinessBefore.proposeEnabled },
  proposal: { httpStatus: proposal.status, status: proposal.json?.status },
  approval: { httpStatus: approval.status, status: approval.json?.status },
  p11After: { status: readinessAfter.status, proposeEnabled: readinessAfter.proposeEnabled, approveEnabled: readinessAfter.approveEnabled },
  final: after, screenshots, traces: { payroll: payrollTrace, approver: approverTrace },
  sqlEvidence: [guardRaw.path, fileSql.path, afterSql.path], verdict: pass ? 'PASS' : 'FAIL', classification: pass ? null : 'product' }
saveData('case4-p10-p11-close', report)
process.stdout.write(JSON.stringify({ verdict: report.verdict, file: report.file, p11Before: report.p11Before,
  proposal: report.proposal, approval: report.approval, final: report.final, traces: report.traces }) + '\n')
if (!pass) throw new HarnessError('DATABASE', 'P-11 did not close May against 14 settled instructions with a different approver.')

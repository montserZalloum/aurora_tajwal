import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gold05_202605' || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 P-7 checker requires the guarded May DB and API/app ports 3630/4803.')
}
const runDir = config.runDir
const p7Path = path.join(runDir, 'data/stage2-gold05-p7-lines.json')
const prior = JSON.parse(readFileSync(p7Path, 'utf8')) as {
  database: string; requested: Array<{ alias: string; sourceCell: string; magnitude: string; sign: 1 | -1; categoryKey: string; categoryLabel: string; signedAmount: string; reason: string }>
  entered: Array<Record<string, any>>; pending: Array<Record<string, any>>; createFailure: Record<string, unknown> | null
  before: Record<string, any>; sqlEvidence?: string[]
}
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  persons: Array<{ id: string; alias: string; jobNumber: string }>
}
if (prior.database !== config.expectedDb || prior.requested.length !== 5 || prior.entered.length !== 5
  || prior.pending.length !== 5 || prior.createFailure !== null) {
  throw new HarnessError('CONFIGURATION', 'Checker resume requires the exact five completed maker proposals and their stored SQL readback.')
}
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const ids = prior.entered.map(row => q(String(row.lineId))).join(',')
if (prior.entered.some(row => typeof row.lineId !== 'string') || new Set(prior.entered.map(row => row.alias)).size !== 5) {
  throw new HarnessError('CONFIGURATION', 'Stored GOLD05 P-7 maker IDs are incomplete or duplicated.')
}
const preApprovalRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'maySettlementLines',(SELECT count(*)::int FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id
      WHERE ps.period_ref='2026-05' AND pl.line_type='settlement_component'),
    'rows',COALESCE((SELECT json_agg(json_build_object('lineId',pl.id,'payslipId',ps.id,'personId',p.id,
      'alias',p.master_job_number,'period',ps.period_ref,'lineType',pl.line_type,'amount',pl.amount::text,
      'exactAmount',pl.exact_amount::text,'category',sc.name_ar,'categorySign',sc.sign,'status',pl.adjustment_status,
      'requestedAmount',pl.adjustment_request->>'amount','targetPeriod',pl.adjustment_request->>'target_period',
      'payable',pl.payable,'proposedBy',proposer.login,'approvedBy',approver.login)
      ORDER BY p.master_job_number)
      FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person p ON p.id=ps.person_id
      LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
      LEFT JOIN user_account proposer ON proposer.id=pl.adjustment_proposed_by
      LEFT JOIN user_account approver ON approver.id=pl.adjustment_approved_by
      WHERE pl.id IN (${ids}) AND pl.line_type='settlement_component'), '[]'::json))::text
`, { name: 'stage2-gold05-p7-checker-pre-approval-readback', config })
const preApproval = JSON.parse(preApprovalRaw.result.trim()) as { database: string; maySettlementLines: number; rows: Array<Record<string, any>> }
const aliasByJob = new Map(world.persons.map(person => [person.jobNumber, person.alias]))
for (const row of preApproval.rows) row.alias = aliasByJob.get(String(row.alias)) ?? null
const preApprovalMismatches = prior.requested.filter(expected => {
  const row = preApproval.rows.find(candidate => candidate.alias === expected.alias)
  return !row || row.status !== 'pending' || row.period !== '2026-05' || row.targetPeriod !== '2026-05'
    || row.category !== expected.categoryLabel || Number(row.categorySign) !== expected.sign
    || Number(row.requestedAmount).toFixed(2) !== Number(`${expected.sign < 0 ? '-' : ''}${expected.magnitude}`).toFixed(2)
    || row.proposedBy !== 'QA-GOLD05-PAYROLL' || row.approvedBy !== null || row.payable !== false
})
if (preApproval.database !== config.expectedDb || preApproval.maySettlementLines !== 5 || preApproval.rows.length !== 5 || preApprovalMismatches.length) {
  throw new HarnessError('DATABASE_GUARD', `GOLD05 P-7 checker refused rows outside the five expected pending proposals: ${JSON.stringify({ preApproval, preApprovalMismatches })}.`)
}

const browser = await launchBrowser(config)
const approved: Array<Record<string, unknown>> = []
let approvalFailure: Record<string, unknown> | null = null
try {
  const context = await createContext(browser, { config, userId: 'QA-GOLD05-HR' })
  try {
    const page = await loginAs(context, 'QA-GOLD05-HR', config)
    for (const [index, item] of prior.entered.entries()) {
      try {
        const result = await p7.approveAdjustment(page, { id: String(item.lineId),
          reason: 'اعتماد فروقات وتسويات GOLD05 May 2026 حسب توجيه التغطية' }, {
          config, ...(index === 0 ? { evidence: 'shot' as const, evidenceKey: 'stage2-p7-gold05-first-checker-approval' } : {}),
        }) as { status?: number; id?: string; approvalStatus?: string }
        approved.push({ alias: item.alias, lineId: result.id, httpStatus: result.status,
          approvalStatus: result.approvalStatus, checker: 'QA-GOLD05-HR / scoped HR checker' })
      } catch (error) {
        const row = error as { name?: unknown; message?: unknown; status?: unknown; kind?: unknown; payload?: unknown }
        approvalFailure = { alias: item.alias, name: typeof row.name === 'string' ? row.name : 'Error',
          message: typeof row.message === 'string' ? row.message : String(error), status: typeof row.status === 'number' ? row.status : null,
          kind: typeof row.kind === 'string' ? row.kind : null, payload: row.payload ?? null,
          bodyText: (await page.locator('body').innerText().catch(() => '')).slice(-6000) }
        await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p7-gold05-checker-error.png'), fullPage: true }).catch(() => undefined)
        break
      }
    }
  } finally { await closeContext(context) }
} finally { await browser.close() }

const finalRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('lineId',pl.id,'payslipId',ps.id,'personId',p.id,
    'jobNumber',p.master_job_number,'period',ps.period_ref,'lineType',pl.line_type,'amount',pl.amount::text,
    'exactAmount',pl.exact_amount::text,'category',sc.name_ar,'categorySign',sc.sign,'status',pl.adjustment_status,
    'requestedAmount',pl.adjustment_request->>'amount','targetPeriod',pl.adjustment_request->>'target_period',
    'payable',pl.payable,'proposedBy',proposer.login,'approvedBy',approver.login)
    ORDER BY p.master_job_number),'[]'::json)::text
  FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person p ON p.id=ps.person_id
    LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
    LEFT JOIN user_account proposer ON proposer.id=pl.adjustment_proposed_by
    LEFT JOIN user_account approver ON approver.id=pl.adjustment_approved_by
  WHERE pl.id IN (${ids}) AND pl.line_type='settlement_component'
`, { name: 'stage2-gold05-p7-checker-approved-readback', config })
const finalRows = JSON.parse(finalRaw.result.trim()) as Array<Record<string, any>>
for (const row of finalRows) row.alias = aliasByJob.get(String(row.jobNumber)) ?? null
const finalMismatches = prior.requested.filter(expected => {
  const row = finalRows.find(candidate => candidate.alias === expected.alias)
  const signed = Number(`${expected.sign < 0 ? '-' : ''}${expected.magnitude}`)
  return !row || row.status !== 'approved' || row.payable !== true || row.period !== '2026-05'
    || row.targetPeriod !== '2026-05' || row.category !== expected.categoryLabel || Number(row.categorySign) !== expected.sign
    || Number(row.amount).toFixed(2) !== signed.toFixed(2) || Number(row.exactAmount).toFixed(2) !== signed.toFixed(2)
    || row.proposedBy !== 'QA-GOLD05-PAYROLL' || row.approvedBy !== 'QA-GOLD05-HR'
})
const report = { database: config.expectedDb, path: 'P-7 → scoped payroll maker proposal → scoped HR checker approval',
  p7BeforeP2: { attempted: true, accepted: false, classification: 'input/prerequisite: P-7 requires a computed payslip',
    evidence: 'data/stage2-gold05-p7-pre-p2-attempt.json' },
  firstHarnessAttempt: { classification: 'harness', detail: 'The maker proposals were created and SQL-verified, but a local verifier expected lowercase login text; stored user_account.login is uppercase. No proposal was duplicated.',
    entered: prior.entered.length, readback: prior.pending.length },
  before: prior.before, requested: prior.requested, entered: prior.entered, preApprovalReadback: preApproval.rows,
  checker: 'QA-GOLD05-HR / scoped HR checker', approved, approvalFailure, finalReadback: finalRows,
  mismatches: finalMismatches, sqlEvidence: [...(prior.sqlEvidence ?? []), preApprovalRaw.path, finalRaw.path],
  valid: approved.length === 5 && finalRows.length === 5 && finalMismatches.length === 0 && !approvalFailure,
  verdictBasis: 'The required verdict compute is sequence 2, which carries the five approved manual P-7 lines.' }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(p7Path, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, makerLines: prior.entered.length, checkerApprovals: approved.length,
  finalRows: finalRows.length, mismatches: finalMismatches, approvalFailure, valid: report.valid })}\n`)
if (!report.valid) throw new HarnessError('DATABASE', `GOLD05 P-7 checker result does not match the requested five lines: ${JSON.stringify({ finalMismatches, approvalFailure })}.`)

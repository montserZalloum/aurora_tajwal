import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_maint05_202605' || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 P-2 sequence 2 requires the guarded May DB and API/app ports 3640/4813.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { client: { nameAr: string }; site: { nameAr: string }; department: { id: string; nameAr: string } }
  persons: Array<{ alias: string; jobNumber: string; id: string }>
}
const seq1 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-p2-seq1-run.json'), 'utf8')) as {
  database: string; runs: Array<{ id: string; sequence: number; status: string }>; persistedRunCount: number
  payslipCount: number; haltedPayslips: unknown[]; actionError: string | null; postedToSequence1Count: number
  postedToSequence1Total: string
}
const p7 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-p7-lines.json'), 'utf8')) as {
  database: string; valid: boolean; requested: Array<{ alias: string; sign: 1 | -1; categoryLabel: string; signedEnteredAmount: string }>
  entered: Array<{ alias: string; lineId: string }>; finalReadback: Array<Record<string, any>>; mismatches: unknown[]
}
const preflight = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-p2-preflight.json'), 'utf8')) as {
  database: string; prerequisitesValid: boolean; ui: { startEnabled: boolean }
}
const priorRun = seq1.runs[0]
if (seq1.database !== config.expectedDb || seq1.persistedRunCount !== 1 || seq1.runs.length !== 1
  || priorRun?.sequence !== 1 || priorRun.status !== 'completed' || seq1.payslipCount !== 42
  || seq1.haltedPayslips.length !== 0 || seq1.actionError !== null
  || seq1.postedToSequence1Count !== 41 || Number(seq1.postedToSequence1Total) !== 4950
  || p7.database !== config.expectedDb || p7.valid !== true || p7.entered.length !== 5 || p7.requested.length !== 5
  || p7.finalReadback.length !== 5 || p7.mismatches.length !== 0
  || preflight.database !== config.expectedDb || preflight.prerequisitesValid !== true || preflight.ui.startEnabled !== true) {
  throw new HarnessError('DATABASE_GUARD', 'P-2 sequence 2 requires completed sequence 1, all advances recovered on sequence 1, five approved P-7 lines, and the May preflight.')
}
const outputPath = path.join(runDir, 'data/stage2-maint05-p2-seq2-run.json')
const markerPath = path.join(runDir, 'data/stage2-maint05-p2-seq2-marker.json')
if (existsSync(outputPath) || existsSync(markerPath)) throw new HarnessError('DATABASE_GUARD', 'MAINT05 P-2 sequence-2 one-shot guard refused: attempt marker or output already exists.')

const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const dept = q(world.scope.department.id)
const p7Ids = p7.entered.map(row => q(row.lineId)).join(',')
const personIds = world.persons.map(person => q(person.id)).join(',')
const beforeRaw = readonlyQuery(`
  WITH runs AS (
    SELECT r.id,r.version_kind,r.sequence,r.status FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
    WHERE ap.department_id=${dept} AND ap.year_month='2026-05'
  )
  SELECT json_build_object('database',current_database(),'client','${world.scope.client.nameAr.replaceAll("'", "''")}',
    'site','${world.scope.site.nameAr.replaceAll("'", "''")}','department','${world.scope.department.nameAr.replaceAll("'", "''")}',
    'periodStatus',(SELECT status FROM accounting_period WHERE department_id=${dept} AND year_month='2026-05'),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'versionKind',version_kind,'sequence',sequence,'status',status) ORDER BY sequence) FROM runs),'[]'::json),
    'slipCount',(SELECT count(*)::int FROM payslip ps JOIN runs r ON r.id=ps.payroll_run_id),
    'settlementLineCount',(SELECT count(*)::int FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN runs r ON r.id=ps.payroll_run_id WHERE pl.line_type='settlement_component'),
    'p7Lines',COALESCE((SELECT json_agg(json_build_object('id',pl.id,'personId',ps.person_id,'amount',pl.amount::text,
      'exactAmount',pl.exact_amount::text,'requestedAmount',pl.adjustment_request->>'amount','category',sc.name_ar,'categorySign',sc.sign,
      'status',pl.adjustment_status,'payable',pl.payable,'proposedBy',maker.login,'approvedBy',checker.login)
      ORDER BY p.master_job_number) FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person p ON p.id=ps.person_id
      LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id LEFT JOIN user_account maker ON maker.id=pl.adjustment_proposed_by
      LEFT JOIN user_account checker ON checker.id=pl.adjustment_approved_by WHERE pl.id IN (${p7Ids}) AND pl.line_type='settlement_component'),'[]'::json),
    'advanceInstallments',COALESCE((SELECT json_agg(json_build_object('personId',p.id,'jobNumber',p.master_job_number,'advanceId',a.id,
      'advanceStatus',a.status,'recoveryStatus',a.recovery_status,'sequence',ai.sequence,'duePeriod',ai.due_period,'amount',ai.amount::text,
      'postedPayslipLineId',ai.posted_payslip_line_id,'lineType',pl.line_type,'lineAmount',pl.amount::text,'payslipId',ps.id,
      'payslipStatus',ps.status,'runId',pr.id,'runSequence',pr.sequence,'runStatus',pr.status)
      ORDER BY p.master_job_number,ai.sequence,a.id) FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id JOIN person p ON p.id=a.person_id
      LEFT JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id LEFT JOIN payslip ps ON ps.id=pl.payslip_id
      LEFT JOIN payroll_run pr ON pr.id=ps.payroll_run_id WHERE p.id IN (${personIds}) AND ai.due_period='2026-05'),'[]'::json))::text
`, { name: 'stage2-maint05-p2-seq2-before', config })
const before = JSON.parse(beforeRaw.result.trim()) as Record<string, any>
const aliasByPersonId = new Map(world.persons.map(person => [person.id, person.alias]))
const p7BeforeMismatches = p7.requested.filter(expected => {
  const line = before.p7Lines.find((row: Record<string, any>) => row.id === p7.entered.find(item => item.alias === expected.alias)?.lineId)
  return !line || line.status !== 'approved' || line.payable !== true || line.category !== expected.categoryLabel
    || Number(line.categorySign) !== expected.sign || Number(line.requestedAmount).toFixed(4) !== Number(expected.signedEnteredAmount).toFixed(4)
    || Number(line.amount).toFixed(4) !== Number(expected.signedEnteredAmount).toFixed(4)
    || line.proposedBy !== 'QA-MAINT05-PAYROLL' || line.approvedBy !== 'QA-MAINT05-HR'
})
const preSequence1Advances = before.advanceInstallments.filter((row: Record<string, any>) => row.runSequence === 1
  && row.runId === priorRun.id && row.lineType === 'advance_repayment' && row.payslipStatus === 'computed')
const preAdvanceCents = before.advanceInstallments.reduce((total: number, row: Record<string, any>) => total + Math.round(Number(row.amount) * 100), 0)
if (before.database !== config.expectedDb || before.client !== world.scope.client.nameAr || before.site !== world.scope.site.nameAr
  || before.department !== world.scope.department.nameAr || before.periodStatus !== 'open' || before.runs.length !== 1
  || before.runs[0]?.id !== priorRun.id || before.runs[0]?.sequence !== 1 || before.runs[0]?.status !== 'completed'
  || before.slipCount !== 42 || before.settlementLineCount !== 5 || before.p7Lines.length !== 5 || p7BeforeMismatches.length
  || before.advanceInstallments.length !== 41 || preSequence1Advances.length !== 41 || preAdvanceCents !== 495000) {
  throw new HarnessError('DATABASE_GUARD', `MAINT05 P-2 sequence-2 preflight refused: ${JSON.stringify({ before, p7BeforeMismatches, sequence1AdvanceCount: preSequence1Advances.length, advanceCents: preAdvanceCents })}.`)
}

mkdirSync(path.dirname(markerPath), { recursive: true, mode: 0o700 })
writeFileSync(markerPath, `${JSON.stringify({ database: config.expectedDb, period: '2026-05', departmentId: world.scope.department.id,
  priorRunId: priorRun.id, sequence: 2, callsAllowed: 1, state: 'attempting', writtenAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-MAINT05-PAYROLL' })
let actionResult: Record<string, unknown> | null = null
let actionError: string | null = null
try {
  const page = await loginAs(context, 'QA-MAINT05-PAYROLL', config)
  await gotoScreen(page, 'P-2', {}, { config })
  try {
    actionResult = await p2.runPayroll(page, { month: '2026-05', scope: world.scope.department.id, stage: 'audit' }, {
      config, evidence: 'shot', evidenceKey: 'stage2-p2-maint05-sequence2',
    }) as unknown as Record<string, unknown>
  } catch (error) {
    actionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p2-maint05-seq2-action-error.png'), fullPage: true }).catch(() => undefined)
  }
} finally { await closeContext(context); await browser.close() }

const afterRaw = readonlyQuery(`
  WITH runs AS (
    SELECT r.id,r.version_kind,r.sequence,r.status,r.started_at,r.computed_at FROM payroll_run r
    JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id=${dept} AND ap.year_month='2026-05'
  ), seq2 AS (SELECT id FROM runs WHERE sequence=2 ORDER BY started_at DESC LIMIT 1)
  SELECT json_build_object('database',current_database(),'periodStatus',(SELECT status FROM accounting_period WHERE department_id=${dept} AND year_month='2026-05'),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'versionKind',version_kind,'sequence',sequence,'status',status,'startedAt',started_at,'computedAt',computed_at) ORDER BY sequence) FROM runs),'[]'::json),
    'sequence2Slips',COALESCE((SELECT json_agg(json_build_object('payslipId',ps.id,'runId',ps.payroll_run_id,'personId',ps.person_id,
      'jobNumber',p.master_job_number,'contractId',ps.employment_contract_id,'isPersonPrimary',ps.is_person_primary,'status',ps.status,'haltReason',ps.halt_reason,
      'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,
      'lines',COALESCE((SELECT json_agg(json_build_object('id',pl.id,'lineType',pl.line_type,'hourClass',pl.hour_class,
        'quantitySeconds',pl.quantity_seconds,'quantity',pl.quantity::text,'unitRate',pl.unit_rate::text,'exactAmount',pl.exact_amount::text,
        'amount',pl.amount::text,'payable',pl.payable,'sourceStatus',pl.source_status,'ruleId',pl.rule_id,'ruleSetId',pl.rule_set_id,
        'ruleSetVersion',pl.rule_set_version,'traceId',pl.trace_id,'sequence',pl.sequence,'settlementCategoryId',pl.settlement_category_id,
        'settlementCategory',sc.name_ar,'adjustmentStatus',pl.adjustment_status,'leaveTypeId',pl.leave_type_id,'leaveType',lt.name_ar)
        ORDER BY pl.sequence) FROM payslip_line pl LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
        LEFT JOIN leave_type lt ON lt.id=pl.leave_type_id WHERE pl.payslip_id=ps.id),'[]'::json)) ORDER BY p.master_job_number)
      FROM payslip ps JOIN person p ON p.id=ps.person_id WHERE ps.payroll_run_id=(SELECT id FROM seq2)),'[]'::json),
    'advanceInstallments',COALESCE((SELECT json_agg(json_build_object('personId',p.id,'jobNumber',p.master_job_number,'advanceId',a.id,
      'advanceStatus',a.status,'recoveryStatus',a.recovery_status,'sequence',ai.sequence,'duePeriod',ai.due_period,'amount',ai.amount::text,
      'postedPayslipLineId',ai.posted_payslip_line_id,'lineType',pl.line_type,'lineAmount',pl.amount::text,'lineExactAmount',pl.exact_amount::text,
      'payslipId',ps.id,'payslipStatus',ps.status,'runId',pr.id,'runSequence',pr.sequence,'runStatus',pr.status)
      ORDER BY p.master_job_number,ai.sequence,a.id) FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id JOIN person p ON p.id=a.person_id
      LEFT JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id LEFT JOIN payslip ps ON ps.id=pl.payslip_id
      LEFT JOIN payroll_run pr ON pr.id=ps.payroll_run_id WHERE p.id IN (${personIds}) AND ai.due_period='2026-05'),'[]'::json))::text
`, { name: 'stage2-maint05-p2-seq2-after', config })
const after = JSON.parse(afterRaw.result.trim()) as { database: string; periodStatus: string | null; runs: Array<Record<string, any>>;
  sequence2Slips: Array<Record<string, any>>; advanceInstallments: Array<Record<string, any>> }
const run2 = after.runs.find(row => row.sequence === 2)
const slips = after.sequence2Slips.map(row => ({ ...row, alias: aliasByPersonId.get(String(row.personId)) ?? String(row.jobNumber) }))
const settlementLines = slips.flatMap(slip => (slip.lines as Array<Record<string, any>>)
  .filter(line => line.lineType === 'settlement_component').map(line => ({ alias: slip.alias, payslipId: slip.payslipId, runId: slip.runId, ...line })))
const p7Seq2Mismatches = p7.requested.filter(expected => {
  const line = settlementLines.find(row => row.alias === expected.alias && row.settlementCategory === expected.categoryLabel)
  return !line || line.adjustmentStatus !== 'approved' || Number(line.amount).toFixed(4) !== Number(expected.signedEnteredAmount).toFixed(4)
    || line.payable !== true
})
const seq2AdvanceRows = after.advanceInstallments.map(row => ({ ...row, alias: aliasByPersonId.get(String(row.personId)) ?? String(row.jobNumber) }))
const seq2PostedAdvances = seq2AdvanceRows.filter(row => row.runSequence === 2 && row.runId === run2?.id
  && row.lineType === 'advance_repayment' && row.payslipStatus === 'computed')
const advanceCents = seq2AdvanceRows.reduce((total, row) => total + Math.round(Number(row.amount) * 100), 0)
const perPersonAdvance = world.persons.map(person => {
  const rows = seq2AdvanceRows.filter(row => row.alias === person.alias)
  return { alias: person.alias, jobNumber: person.jobNumber, installmentCount: rows.length,
    totalMayAmount: (rows.reduce((sum, row) => sum + Number(row.amount), 0)).toFixed(2),
    installments: rows.map(row => ({ advanceId: row.advanceId, sequence: row.sequence, amount: row.amount,
      postedPayslipLineId: row.postedPayslipLineId, runId: row.runId, runSequence: row.runSequence,
      lineType: row.lineType, lineAmount: row.lineAmount, payslipStatus: row.payslipStatus })) }
})
const haltedPayslips = slips.filter(row => row.status === 'halted' || Boolean(row.haltReason)).map(row => ({ alias: row.alias, status: row.status, haltReason: row.haltReason }))
const report = { database: config.expectedDb, actor: 'QA-MAINT05-PAYROLL / scoped payroll accountant', period: '2026-05', scope: world.scope,
  departmentId: world.scope.department.id, sequence: 2, callsToP2RunAction: 1, priorRun, before,
  p7LinesSequence1: before.p7Lines, actionResult, actionError, runs: after.runs, sequence2Run: run2 ?? null,
  sequence2SlipCount: slips.length, sequence2Slips: slips, sequence2SettlementLines: settlementLines,
  sequence2AdvanceInstallmentCount: seq2AdvanceRows.length, sequence2AdvancePostedCount: seq2PostedAdvances.length,
  sequence2AdvanceTotal: (advanceCents / 100).toFixed(2), sequence2AdvanceRecoveryByPerson: perPersonAdvance,
  p7Seq2Mismatches, haltedPayslips, closeOrPaymentActions: 0, sqlEvidence: [beforeRaw.path, afterRaw.path],
  stopRule: haltedPayslips.length ? 'HALT: record sequence-2 halt reasons by alias; do not fix or recompute.' : null }
writeFileSync(markerPath, `${JSON.stringify({ database: config.expectedDb, period: '2026-05', departmentId: world.scope.department.id,
  priorRunId: priorRun.id, state: 'attempted', calls: 1, persistedRunCount: after.runs.length, sequence2RunId: run2?.id ?? null,
  writtenAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, callsToP2RunAction: 1, actionError, runCount: after.runs.length,
  sequence2: run2 ?? null, slips: slips.length, settlementLines: settlementLines.length, p7Seq2Mismatches,
  advances: seq2AdvanceRows.length, advancesOnSequence2: seq2PostedAdvances.length, advanceTotal: report.sequence2AdvanceTotal,
  haltedPayslips, closeOrPaymentActions: 0 })}\n`)
if (after.database !== config.expectedDb || after.runs.length !== 2 || !run2 || !['completed', 'halted'].includes(String(run2.status))
  || slips.length !== 42 || settlementLines.length !== 5 || seq2AdvanceRows.length !== 41 || seq2PostedAdvances.length !== 41
  || advanceCents !== 495000 || p7Seq2Mismatches.length || haltedPayslips.length || actionError) {
  throw new HarnessError('DATABASE', `P-2 sequence 2 is halted or failed a readback gate; preserve this result and stop: ${JSON.stringify({ run2, slips: slips.length, settlementLines: settlementLines.length, advances: seq2AdvanceRows.length, seq2Posted: seq2PostedAdvances.length, advanceCents, p7Seq2Mismatches, haltedPayslips, actionError })}.`)
}

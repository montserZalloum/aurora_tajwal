import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
  throw new HarnessError('CONFIGURATION', 'MAINT05 P-2 sequence 1 requires the guarded working DB and API/app ports 3640/4813.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world2.json'), 'utf8')) as {
  scope: { client: { nameAr: string }; site: { id: string; nameAr: string }; department: { id: string; nameAr: string } }
  persons: Array<{ id: string; alias: string; jobNumber: string; nameAr: string }>
  contracts: Array<{ id: string; alias: string; attendanceType: string; payRateKind: string; payRate: string;
    patternAssignments: Array<{ patternCode: string }> }>
}
const preflight = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-p2-preflight.json'), 'utf8')) as {
  database: string; prerequisitesValid: boolean; ui: { startEnabled: boolean }; sqlState: { payrollRuns: number; payslips: number;
    dailySheets: number; completedApprovalInstances: number; openSheets: Array<{ date: string; status: string }> }
}
if (preflight.database !== config.expectedDb || preflight.prerequisitesValid !== true || preflight.ui.startEnabled !== true
  || preflight.sqlState.payrollRuns !== 0 || preflight.sqlState.payslips !== 0 || preflight.sqlState.dailySheets !== 31
  || preflight.sqlState.completedApprovalInstances !== 29 || preflight.sqlState.openSheets.length !== 2
  || !preflight.sqlState.openSheets.some(row => row.date === '2026-05-01') || !preflight.sqlState.openSheets.some(row => row.date === '2026-05-02')) {
  throw new HarnessError('CONFIGURATION', `P-2 sequence 1 guard refused: readiness/prerequisite checkpoint changed: ${JSON.stringify(preflight)}.`)
}
const { client, site, department } = world.scope
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const dept = q(department.id)
const personIds = world.persons.map(row => q(row.id)).join(',')
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'periodStatus',(SELECT status FROM accounting_period WHERE department_id=${dept} AND year_month='2026-05'),
    'attendance',(SELECT count(*) FROM attendance_record ar WHERE ar.department_id=${dept} AND ar.entry_date>=DATE '2026-05-01' AND ar.entry_date<DATE '2026-06-01' AND NOT ar.voided_by_reattribution),
    'dailySheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=${dept} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
    'completedApprovalInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
      WHERE ds.department_id=${dept} AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),
    'openSheetDates',COALESCE((SELECT json_agg(ds.sheet_date::text ORDER BY ds.sheet_date) FROM daily_sheet ds WHERE ds.department_id=${dept}
      AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ds.status='open'),'[]'::json),
    'payrollRuns',(SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id=${dept} AND ap.year_month='2026-05'),
    'payslips',(SELECT count(*) FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id
      WHERE ap.department_id=${dept} AND ap.year_month='2026-05'),
    'advanceInstallments',(SELECT count(*) FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id WHERE a.person_id IN (${personIds}) AND ai.due_period='2026-05'),
    'advanceAmount',(SELECT COALESCE(sum(ai.amount),0)::text FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id WHERE a.person_id IN (${personIds}) AND ai.due_period='2026-05'))::text
`, { name: 'stage2-maint05-p2-seq1-before-guard', config })
const before = JSON.parse(beforeRaw.result.trim()) as Record<string, any>
if (before.database !== config.expectedDb || before.payrollRuns !== 0 || before.payslips !== 0 || before.dailySheets !== 31
  || before.completedApprovalInstances !== 29 || before.attendance === 0 || before.advanceInstallments !== 41 || Number(before.advanceAmount) !== 4950
  || JSON.stringify(before.openSheetDates) !== JSON.stringify(['2026-05-01', '2026-05-02'])) {
  throw new HarnessError('DATABASE_GUARD', `P-2 one-run SQL guard refused: ${JSON.stringify(before)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-MAINT05-PAYROLL' })
let actionResult: Record<string, unknown> | null = null
let actionError: string | null = null
try {
  const page = await loginAs(context, 'QA-MAINT05-PAYROLL', config)
  await gotoScreen(page, 'P-2', {}, { config })
  try {
    // One sequence-1 audit computation only; this invocation is never retried.
    actionResult = await p2.runPayroll(page, { month: '2026-05', scope: department.id, stage: 'audit' }, {
      config, evidence: 'shot', evidenceKey: 'stage2-p2-maint05-sequence1',
    }) as unknown as Record<string, unknown>
  } catch (error) {
    actionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p2-maint05-seq1-action-error.png'), fullPage: true }).catch(() => undefined)
  }
} finally { await closeContext(context); await browser.close() }

const readbackRaw = readonlyQuery(`
  WITH runs AS (
    SELECT r.id,r.version_kind,r.sequence,r.status,r.computed_at,r.started_at
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      WHERE ap.department_id=${dept} AND ap.year_month='2026-05'
  ), slips AS (
    SELECT ps.id AS payslip_id,ps.payroll_run_id,ps.person_id,ps.employment_contract_id,ps.is_person_primary,ps.status,ps.halt_reason,
      ps.gross,ps.deductions,ps.net,p.master_job_number AS job_number,
      COALESCE((SELECT json_agg(json_build_object('id',pl.id,'lineType',pl.line_type,'hourClass',pl.hour_class,
        'quantitySeconds',pl.quantity_seconds,'quantity',pl.quantity::text,'unitRate',pl.unit_rate::text,'exactAmount',pl.exact_amount::text,
        'amount',pl.amount::text,'payable',pl.payable,'sourceStatus',pl.source_status,'ruleId',pl.rule_id,'ruleSetId',pl.rule_set_id,
        'ruleSetVersion',pl.rule_set_version,'traceId',pl.trace_id,'sequence',pl.sequence,'settlementCategoryId',pl.settlement_category_id,
        'settlementCategory',sc.name_ar,'adjustmentStatus',pl.adjustment_status,'leaveTypeId',pl.leave_type_id,'leaveType',lt.name_ar)
        ORDER BY pl.sequence) FROM payslip_line pl LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
          LEFT JOIN leave_type lt ON lt.id=pl.leave_type_id WHERE pl.payslip_id=ps.id),'[]'::json) AS lines
    FROM payslip ps JOIN person p ON p.id=ps.person_id
    WHERE ps.payroll_run_id IN (SELECT id FROM runs)
  )
  SELECT json_build_object('database',current_database(),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'versionKind',version_kind,'sequence',sequence,'status',status,'startedAt',started_at,'computedAt',computed_at) ORDER BY sequence,id) FROM runs),'[]'::json),
    'slips',COALESCE((SELECT json_agg(json_build_object('payslipId',payslip_id,'runId',payroll_run_id,'personId',person_id,'jobNumber',job_number,
      'contractId',employment_contract_id,'isPersonPrimary',is_person_primary,'status',status,'haltReason',halt_reason,
      'gross',gross::text,'deductions',deductions::text,'net',net::text,'lines',lines) ORDER BY job_number) FROM slips),'[]'::json),
    'runCount',(SELECT count(*) FROM runs),
    'advanceInstallments',COALESCE((SELECT json_agg(json_build_object('alias',p.master_job_number,'advanceId',a.id,'advanceStatus',a.status,
      'recoveryStatus',a.recovery_status,'sequence',ai.sequence,'duePeriod',ai.due_period,'installmentAmount',ai.amount::text,
      'migrationPosted',ai.migration_posted,'postedPayslipLineId',ai.posted_payslip_line_id,'lineType',pl.line_type,'lineAmount',pl.amount::text,
      'lineExactAmount',pl.exact_amount::text,'payslipId',ps.id,'payslipStatus',ps.status,'haltReason',ps.halt_reason,
      'payrollRunId',pr.id,'runSequence',pr.sequence,'runStatus',pr.status)
      ORDER BY p.master_job_number,ai.sequence,a.id) FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id JOIN person p ON p.id=a.person_id
      LEFT JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id LEFT JOIN payslip ps ON ps.id=pl.payslip_id
      LEFT JOIN payroll_run pr ON pr.id=ps.payroll_run_id WHERE p.id IN (${personIds}) AND ai.due_period='2026-05'),'[]'::json))::text
`, { name: 'stage2-maint05-p2-seq1-readback', config })
const readback = JSON.parse(readbackRaw.result.trim()) as { database: string; runs: Array<Record<string, any>>; slips: Array<Record<string, any>>;
  runCount: number; advanceInstallments: Array<Record<string, any>> }
const personById = new Map(world.persons.map(person => [person.id, person]))
const contractById = new Map(world.contracts.map(contract => [contract.id, contract]))
const slips = readback.slips.map(row => {
  const person = personById.get(String(row.personId))
  const contract = contractById.get(String(row.contractId))
  return { ...row, alias: person?.alias ?? null, personName: person?.nameAr ?? null,
    attendanceType: contract?.attendanceType ?? null, payRateKind: contract?.payRateKind ?? null, payRate: contract?.payRate ?? null,
    patternCode: contract?.patternAssignments[0]?.patternCode ?? null }
})
const advanceByAlias = new Map<string, Array<Record<string, any>>>()
for (const installment of readback.advanceInstallments) {
  advanceByAlias.set(String(installment.alias), [...(advanceByAlias.get(String(installment.alias)) ?? []), installment])
}
const advanceCents = readback.advanceInstallments.reduce((sum, row) => sum + Math.round(Number(row.installmentAmount) * 100), 0)
const postedToSeq1 = readback.advanceInstallments.filter(row => row.postedPayslipLineId && row.runSequence === 1)
const advanceLineByAlias = [...advanceByAlias.entries()].map(([alias, rows]) => ({ alias, installmentCount: rows.length,
  plannedAmount: (rows.reduce((sum, row) => sum + Number(row.installmentAmount), 0)).toFixed(2),
  lines: rows.map(row => ({ installmentSequence: row.sequence, amount: row.installmentAmount, lineType: row.lineType,
    exactLineAmount: row.lineExactAmount, lineAmount: row.lineAmount, payslipStatus: row.payslipStatus, runSequence: row.runSequence }))
})).sort((a, b) => a.alias.localeCompare(b.alias))
const haltedPayslips = slips.filter(row => row.status === 'halted' || Boolean(row.haltReason)).map(row => ({ alias: row.alias,
  jobNumber: row.jobNumber, status: row.status, haltReason: row.haltReason }))
const report = { database: config.expectedDb, actor: 'QA-MAINT05-PAYROLL / scoped payroll accountant', period: '2026-05', scope: world.scope,
  stage: 'audit', callsToP2RunAction: 1, before, actionResult, actionError, persistedRunCount: readback.runCount,
  runs: readback.runs, payslipCount: slips.length, payslips: slips, haltedPayslips, advanceInstallments: readback.advanceInstallments,
  advanceRecoveryByPerson: advanceLineByAlias, advanceInstallmentCount: readback.advanceInstallments.length,
  advanceInstallmentTotal: (advanceCents / 100).toFixed(2), postedToSequence1Count: postedToSeq1.length,
  postedToSequence1Total: (postedToSeq1.reduce((sum, row) => sum + Number(row.installmentAmount), 0)).toFixed(2),
  closeOrPaymentActions: 0, sqlEvidence: [beforeRaw.path, readbackRaw.path],
  stopRule: haltedPayslips.length ? 'HALT: report every halted alias and halt reason; do not fix or recompute.' : null }
const dataPath = path.join(runDir, 'data/stage2-maint05-p2-seq1-run.json')
const systemPath = path.join(runDir, 'system/payslips-seq1.json')
mkdirSync(path.dirname(dataPath), { recursive: true, mode: 0o700 })
mkdirSync(path.dirname(systemPath), { recursive: true, mode: 0o700 })
writeFileSync(dataPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
writeFileSync(systemPath, `${JSON.stringify({ database: config.expectedDb, period: '2026-05', sequence: 1, runs: readback.runs,
  payslipCount: slips.length, slips, advanceInstallments: readback.advanceInstallments, advanceRecoveryByPerson: advanceLineByAlias,
  advanceInstallmentCount: readback.advanceInstallments.length, advanceInstallmentTotal: report.advanceInstallmentTotal,
  postedToSequence1Count: postedToSeq1.length, postedToSequence1Total: report.postedToSequence1Total, sqlEvidence: readbackRaw.path }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, callsToP2RunAction: 1, persistedRunCount: report.persistedRunCount,
  runs: report.runs, payslipCount: report.payslipCount, haltedPayslips, advanceInstallments: report.advanceInstallmentCount,
  advanceTotal: report.advanceInstallmentTotal, postedToSequence1: report.postedToSequence1Count,
  postedToSequence1Total: report.postedToSequence1Total, actionError })}\n`)
if (readback.database !== config.expectedDb || readback.runCount !== 1 || readback.runs[0]?.sequence !== 1
  || readback.slips.length !== 42 || readback.advanceInstallments.length !== 41 || advanceCents !== 495000
  || haltedPayslips.length || actionError || readback.runs[0]?.status !== 'completed') {
  throw new HarnessError('DATABASE', `P-2 sequence 1 halted or failed a readback gate; stop without P-7/recompute: ${JSON.stringify({
    runs: readback.runs, slips: readback.slips.length, haltedPayslips, advanceInstallments: readback.advanceInstallments.length,
    advanceTotal: (advanceCents / 100).toFixed(2), postedToSeq1: postedToSeq1.length, actionError })}.`)
}

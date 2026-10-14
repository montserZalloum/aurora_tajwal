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
if (config.expectedDb !== 'tajwal_qa_gold05_202605' || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 P-2 sequence 2 requires the guarded May DB and API/app ports 3630/4803.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { client: { nameAr: string }; site: { nameAr: string }; department: { id: string; nameAr: string } }
  persons: Array<{ alias: string; jobNumber: string; id: string }>
}
const sequence1 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-p2-run.json'), 'utf8')) as {
  database: string; runs: Array<{ id: string; sequence: number; status: string }>; persistedRunCount: number
  payslipCount: number; haltedPayslips: unknown[]; actionError: string | null
}
const p7 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-p7-lines.json'), 'utf8')) as {
  database: string; valid: boolean; requested: Array<{ alias: string; magnitude: string; sign: 1 | -1; categoryLabel: string; signedAmount: string }>
  entered: Array<{ alias: string; lineId: string }>; finalReadback: Array<Record<string, any>>; mismatches: unknown[]
}
const p2Preflight = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-p2-preflight.json'), 'utf8')) as {
  database: string; ui: { startEnabled: boolean }; sqlState: { advanceCount: number; advancePlans: number; mayAdvanceInstallments: number; mayAdvanceRecovery: string }
}
const priorRun = sequence1.runs[0]
if (sequence1.database !== config.expectedDb || sequence1.persistedRunCount !== 1 || sequence1.runs.length !== 1
  || priorRun?.sequence !== 1 || priorRun.status !== 'completed' || sequence1.payslipCount !== 14
  || sequence1.haltedPayslips.length !== 0 || sequence1.actionError !== null
  || p7.database !== config.expectedDb || p7.valid !== true || p7.entered.length !== 5 || p7.requested.length !== 5
  || p7.finalReadback.length !== 5 || p7.mismatches.length !== 0 || p2Preflight.database !== config.expectedDb
  || p2Preflight.ui.startEnabled !== true) {
  throw new HarnessError('DATABASE_GUARD', 'P-2 sequence-2 refused: sequence 1, five approved P-7 lines, or the original May readiness evidence differs.')
}
const outputPath = path.join(runDir, 'data/stage2-gold05-p2-seq2-run.json')
const markerPath = path.join(runDir, 'data/stage2-gold05-p2-seq2-marker.json')
if (existsSync(outputPath) || existsSync(markerPath)) throw new HarnessError('DATABASE_GUARD', 'GOLD05 P-2 sequence-2 one-shot guard refused: an attempt marker or output already exists.')
const departmentId = world.scope.department.id.replaceAll("'", "''")
const aliasByJob = new Map(world.persons.map(person => [person.jobNumber, person.alias]))
const p7Ids = p7.entered.map(row => `'${row.lineId.replaceAll("'", "''")}'`).join(',')
const beforeRaw = readonlyQuery(`
  WITH runs AS (
    SELECT r.id,r.version_kind,r.sequence,r.status,r.started_at,r.computed_at
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-05'
  )
  SELECT json_build_object('database',current_database(),'client','${world.scope.client.nameAr.replaceAll("'", "''")}','site','${world.scope.site.nameAr.replaceAll("'", "''")}','department','${world.scope.department.nameAr.replaceAll("'", "''")}',
    'periodStatus',(SELECT status FROM accounting_period WHERE department_id='${departmentId}' AND year_month='2026-05'),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'versionKind',version_kind,'sequence',sequence,'status',status) ORDER BY sequence,id) FROM runs),'[]'::json),
    'slipCount',(SELECT count(*)::int FROM payslip ps JOIN runs r ON r.id=ps.payroll_run_id),
    'settlementLineCount',(SELECT count(*)::int FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN runs r ON r.id=ps.payroll_run_id WHERE pl.line_type='settlement_component'),
    'targetLines',COALESCE((SELECT json_agg(json_build_object('id',pl.id,'payslipId',pl.payslip_id,'personId',p.id,'jobNumber',p.master_job_number,
      'amount',pl.amount::text,'exactAmount',pl.exact_amount::text,'category',sc.name_ar,'categorySign',sc.sign,'status',pl.adjustment_status,
      'payable',pl.payable,'proposedBy',maker.login,'approvedBy',checker.login)
      ORDER BY p.master_job_number) FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person p ON p.id=ps.person_id
      LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
      LEFT JOIN user_account maker ON maker.id=pl.adjustment_proposed_by LEFT JOIN user_account checker ON checker.id=pl.adjustment_approved_by
      WHERE pl.id IN (${p7Ids}) AND pl.line_type='settlement_component'),'[]'::json),
    'advanceCount',(SELECT count(*)::int FROM advance a WHERE a.person_id IN (${world.persons.map(person => `'${person.id.replaceAll("'", "''")}'`).join(',')})),
    'postedAdvancePlans',(SELECT count(*)::int FROM opening_balance_plan WHERE kind='advance_plan' AND status='posted'),
    'mayAdvanceInstallments',(SELECT count(*)::int FROM opening_balance_installment oi JOIN opening_balance_plan p ON p.id=oi.plan_id
      WHERE p.kind='advance_plan' AND oi.due_period='2026-05' AND oi.state='scheduled'),
    'mayAdvanceRecovery',(SELECT COALESCE(sum(oi.amount),0)::text FROM opening_balance_installment oi JOIN opening_balance_plan p ON p.id=oi.plan_id
      WHERE p.kind='advance_plan' AND oi.due_period='2026-05' AND oi.state='scheduled'))::text
`, { name: 'stage2-gold05-p2-seq2-before', config })
const before = JSON.parse(beforeRaw.result.trim()) as Record<string, any>
const beforeLineMismatches = p7.requested.filter(expected => {
  const actual = before.targetLines.find((row: Record<string, any>) => row.id === p7.entered.find(line => line.alias === expected.alias)?.lineId)
  const amount = Number(expected.signedAmount)
  return !actual || actual.status !== 'approved' || actual.payable !== true || Number(actual.categorySign) !== expected.sign
    || actual.category !== expected.categoryLabel || Number(actual.amount).toFixed(2) !== amount.toFixed(2)
    || actual.proposedBy !== 'QA-GOLD05-PAYROLL' || actual.approvedBy !== 'QA-GOLD05-HR'
})
if (before.database !== config.expectedDb || before.client !== world.scope.client.nameAr || before.site !== world.scope.site.nameAr
  || before.department !== world.scope.department.nameAr || before.periodStatus !== 'open' || before.runs.length !== 1
  || before.runs[0]?.id !== priorRun.id || before.runs[0]?.sequence !== 1 || before.runs[0]?.status !== 'completed'
  || before.slipCount !== 14 || before.settlementLineCount !== 5 || before.targetLines.length !== 5 || beforeLineMismatches.length
  || before.advanceCount !== 0 || before.postedAdvancePlans !== 0 || before.mayAdvanceInstallments !== 0 || Number(before.mayAdvanceRecovery) !== 0) {
  throw new HarnessError('DATABASE_GUARD', `P-2 sequence-2 exact-cell/P-7/advance guard refused: ${JSON.stringify({ before, beforeLineMismatches })}.`)
}
mkdirSync(path.dirname(markerPath), { recursive: true, mode: 0o700 })
writeFileSync(markerPath, `${JSON.stringify({ database: config.expectedDb, period: '2026-05', departmentId: world.scope.department.id,
  priorRunId: priorRun.id, sequence: 2, callsAllowed: 1, state: 'attempting', writtenAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GOLD05-PAYROLL' })
let actionResult: Record<string, unknown> | null = null
let actionError: string | null = null
try {
  const page = await loginAs(context, 'QA-GOLD05-PAYROLL', config)
  await gotoScreen(page, 'P-2', {}, { config })
  try {
    actionResult = await p2.runPayroll(page, { month: '2026-05', scope: world.scope.department.id, stage: 'audit' }, {
      config, evidence: 'shot', evidenceKey: 'stage2-p2-gold05-sequence2',
    }) as unknown as Record<string, unknown>
  } catch (error) {
    actionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p2-gold05-sequence2-error.png'), fullPage: true }).catch(() => undefined)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const afterRaw = readonlyQuery(`
  WITH runs AS (
    SELECT r.id,r.version_kind,r.sequence,r.status,r.started_at,r.computed_at
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-05'
  ), seq2 AS (SELECT id FROM runs WHERE sequence=2 ORDER BY started_at DESC LIMIT 1)
  SELECT json_build_object('database',current_database(),
    'periodStatus',(SELECT status FROM accounting_period WHERE department_id='${departmentId}' AND year_month='2026-05'),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'versionKind',version_kind,'sequence',sequence,'status',status,'startedAt',started_at,'computedAt',computed_at) ORDER BY sequence,id) FROM runs),'[]'::json),
    'sequence2Slips',COALESCE((SELECT json_agg(json_build_object('alias',p.master_job_number,'personId',p.id,'payslipId',ps.id,'status',ps.status,'haltReason',ps.halt_reason,
      'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,'payrollRunId',ps.payroll_run_id,
      'lines',COALESCE((SELECT json_agg(json_build_object('id',pl.id,'lineType',pl.line_type,'hourClass',pl.hour_class,'quantitySeconds',pl.quantity_seconds,
        'quantity',pl.quantity::text,'unitRate',pl.unit_rate::text,'exactAmount',pl.exact_amount::text,'amount',pl.amount::text,
        'settlementCategoryId',pl.settlement_category_id,'settlementCategory',sc.name_ar,'adjustmentStatus',pl.adjustment_status,'sequence',pl.sequence) ORDER BY pl.sequence)
        FROM payslip_line pl LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id WHERE pl.payslip_id=ps.id),'[]'::json)) ORDER BY p.master_job_number)
      FROM payslip ps JOIN person p ON p.id=ps.person_id WHERE ps.payroll_run_id=(SELECT id FROM seq2)),'[]'::json))::text
`, { name: 'stage2-gold05-p2-seq2-after', config })
const after = JSON.parse(afterRaw.result.trim()) as {
  database: string; periodStatus: string | null; runs: Array<Record<string, any>>; sequence2Slips: Array<Record<string, any>>
}
const run2 = after.runs.find(run => run.sequence === 2)
const sequence2Slips = after.sequence2Slips.map(slip => ({ ...slip, alias: aliasByJob.get(String(slip.alias)) ?? String(slip.alias) }))
const sequence2SettlementLines = sequence2Slips.flatMap(slip => (slip.lines as Array<Record<string, any>>)
  .filter(line => line.lineType === 'settlement_component').map(line => ({ alias: slip.alias, payslipId: slip.payslipId, payrollRunId: slip.payrollRunId, ...line })))
const carriedLineMismatches = p7.requested.filter(expected => {
  const line = sequence2SettlementLines.find(row => row.alias === expected.alias && row.settlementCategory === expected.categoryLabel)
  return !line || line.adjustmentStatus !== 'approved'
    || Number(line.amount).toFixed(2) !== Number(expected.signedAmount).toFixed(2)
    || Number(line.exactAmount).toFixed(2) !== Number(expected.signedAmount).toFixed(2)
})
const haltedPayslips = sequence2Slips.filter(slip => slip.status === 'halted' || Boolean(slip.haltReason))
const report = { database: config.expectedDb, actor: 'QA-GOLD05-PAYROLL / scoped payroll accountant', period: '2026-05',
  scope: world.scope, departmentId: world.scope.department.id, sequence: 2, callsToP2RunAction: 1,
  priorRun, before, p7Inputs: p7.requested, p7LinesSequence1: before.targetLines,
  actionResult, actionError, runs: after.runs, sequence2Run: run2 ?? null, sequence2Slips,
  sequence2SlipCount: sequence2Slips.length, sequence2SettlementLines,
  carriedLineMismatches, haltedPayslips: haltedPayslips.map(slip => ({ alias: slip.alias, haltReason: slip.haltReason })),
  closeOrPaymentActions: 0, sqlEvidence: [beforeRaw.path, afterRaw.path],
  stopRule: haltedPayslips.length ? 'HALT: record sequence-2 halt reasons by alias and do not repair or recompute.' : null }
writeFileSync(markerPath, `${JSON.stringify({ database: config.expectedDb, period: '2026-05', departmentId: world.scope.department.id,
  priorRunId: priorRun.id, state: 'attempted', calls: 1, persistedRunCount: after.runs.length, sequence2RunId: run2?.id ?? null,
  writtenAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, callsToP2RunAction: 1, actionError, runCount: after.runs.length,
  sequence2: run2 ?? null, slips: sequence2Slips.length, settlementLines: sequence2SettlementLines.length,
  carriedLineMismatches, haltedPayslips: report.haltedPayslips, closeOrPaymentActions: 0 })}\n`)
if (after.database !== config.expectedDb || after.runs.length !== 2 || !run2 || !['completed', 'halted'].includes(String(run2.status))
  || sequence2Slips.length !== 14 || sequence2SettlementLines.length !== 5) process.exitCode = 1

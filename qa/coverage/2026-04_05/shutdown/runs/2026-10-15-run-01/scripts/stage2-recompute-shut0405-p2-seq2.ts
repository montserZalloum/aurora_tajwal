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
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 sequence-2 recompute requires the guarded working DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const markerPath = path.join(runDir, 'data/stage2-shut0405-p2-seq2-marker.json')
const outputPath = path.join(runDir, 'data/stage2-shut0405-p2-seq2-run.json')
if (existsSync(outputPath) || existsSync(markerPath)) throw new HarnessError('CONFIGURATION', 'SHUT0405 sequence-2 one-shot guard refused: output or attempt marker already exists.')
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; masterJobNumber: string }>; cycle: { id: string }
}
const seq1 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-p2-seq1-run.json'), 'utf8')) as {
  database: string; runCount: number; runs: Array<{ id: string; sequence: number; status: string; payCycleId: string }>
  payslipCount: number; bothHalvesPriced: boolean; haltedPayslips: unknown[]; stopReason: string | null
}
const p7 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-p7-lines.json'), 'utf8')) as {
  database: string; valid: boolean; entered: Array<{ alias: string; lineId: string; targetPeriod: string }>
  finalReadback: Array<Record<string, unknown>>; mismatches: unknown[]; amountTotal: string
}
const advances = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-advance-recovery-seq1.json'), 'utf8')) as {
  database: string; totalInstallments: number; totalAmount: number; postedCount: number; postedAmount: string
  unpostedCount: number; unpostedAmount: string
}
const priorRun = seq1.runs[0]
if (seq1.database !== config.expectedDb || seq1.runCount !== 1 || priorRun?.sequence !== 1 || priorRun.status !== 'completed'
  || priorRun.payCycleId !== world.cycle.id || seq1.payslipCount !== 73 || !seq1.bothHalvesPriced
  || seq1.haltedPayslips.length || seq1.stopReason || p7.database !== config.expectedDb || p7.valid !== true
  || p7.entered.length !== 6 || p7.finalReadback.length !== 6 || p7.mismatches.length || Number(p7.amountTotal) !== 35
  || advances.database !== config.expectedDb || advances.totalInstallments !== 30 || advances.totalAmount !== 3540
  || advances.postedCount !== 25 || Number(advances.postedAmount) !== 3180 || advances.unpostedCount !== 5
  || Number(advances.unpostedAmount) !== 360) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 recompute requires the completed same-cycle sequence 1, six approved P-7 lines, and the recorded May advance state.')
}
const cycleId = world.cycle.id.replaceAll("'", "''")
const p7Ids = p7.entered.map(row => `'${row.lineId.replaceAll("'", "''")}'`).join(',')
const beforeRaw = readonlyQuery(`
  WITH runs AS (SELECT r.id,r.sequence,r.version_kind,r.status FROM payroll_run r WHERE r.pay_cycle_id='${cycleId}')
  SELECT json_build_object('database',current_database(),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'sequence',sequence,'versionKind',version_kind,'status',status) ORDER BY sequence) FROM runs),'[]'::json),
    'slipCount',(SELECT count(*)::int FROM payslip ps JOIN runs r ON r.id=ps.payroll_run_id),
    'p7Lines',COALESCE((SELECT json_agg(json_build_object('id',pl.id,'personId',ps.person_id,'period',trim(ps.period_ref),
      'runId',r.id,'runSequence',r.sequence,'amount',pl.amount::text,'requestedAmount',pl.adjustment_request->>'amount',
      'targetPeriod',pl.adjustment_request->>'target_period','category',sc.name_ar,'status',pl.adjustment_status,
      'payable',pl.payable,'proposedBy',maker.login,'approvedBy',checker.login)
      ORDER BY p.master_job_number,r.sequence) FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id
      JOIN payroll_run r ON r.id=ps.payroll_run_id JOIN person p ON p.id=ps.person_id
      LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
      LEFT JOIN user_account maker ON maker.id=pl.adjustment_proposed_by LEFT JOIN user_account checker ON checker.id=pl.adjustment_approved_by
      WHERE pl.id IN (${p7Ids}) AND pl.line_type='settlement_component'),'[]'::json),
    'p7LineCountOnSequence1',(SELECT count(*)::int FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id
      JOIN payroll_run r ON r.id=ps.payroll_run_id WHERE pl.id IN (${p7Ids}) AND r.sequence=1 AND r.pay_cycle_id='${cycleId}'),
    'advanceInstallmentCount',(SELECT count(*)::int FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id
      JOIN person p ON p.id=a.person_id WHERE p.id IN (${world.people.map(person => `'${person.personId.replaceAll("'", "''")}'`).join(',')})
        AND ai.due_period='2026-05'))::text
`, { name: 'stage2-shut0405-p2-seq2-before-preflight', config })
const before = JSON.parse(beforeRaw.result.trim()) as { database: string; runs: Array<{ id: string; sequence: number; versionKind: string; status: string }>
  slipCount: number; p7Lines: Array<Record<string, any>>; p7LineCountOnSequence1: number; advanceInstallmentCount: number }
const aliasByPersonId = new Map(world.people.map(person => [person.personId, person.alias]))
const p7Before: Array<Record<string, any>> = before.p7Lines.map(row => ({ ...row, alias: aliasByPersonId.get(String(row.personId)) ?? 'unmapped' }))
const p7BeforeMismatches = p7.entered.filter(expected => {
  const row = p7Before.find(candidate => candidate.id === expected.lineId)
  const expectedLine = p7.finalReadback.find(candidate => candidate.lineId === expected.lineId) as Record<string, any> | undefined
  return !row || !expectedLine || row.status !== 'approved' || row.payable !== true || row.alias !== expected.alias
    || row.period !== expected.targetPeriod || row.targetPeriod !== expected.targetPeriod || row.category !== expectedLine.category
    || Number(row.amount).toFixed(4) !== Number(expectedLine.amount).toFixed(4)
    || row.proposedBy !== 'QA-SHUT0405-PAYROLL' || row.approvedBy !== 'QA-SHUT0405-HR'
})
if (before.database !== config.expectedDb || before.runs.length !== 1 || before.runs[0]?.id !== priorRun.id
  || before.runs[0]?.sequence !== 1 || before.runs[0]?.status !== 'completed' || before.slipCount !== 73
  || before.p7LineCountOnSequence1 !== 6 || p7BeforeMismatches.length || before.advanceInstallmentCount !== 30) {
  throw new HarnessError('DATABASE', `SHUT0405 sequence-2 preflight refused: ${JSON.stringify({ before, p7BeforeMismatches })}.`)
}
mkdirSync(path.dirname(markerPath), { recursive: true, mode: 0o700 })
writeFileSync(markerPath, `${JSON.stringify({ database: config.expectedDb, cycleId: world.cycle.id, priorRunId: priorRun.id,
  intendedSequence: 2, callsAllowed: 1, state: 'attempting', writtenAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-PAYROLL' })
let actionResult: Record<string, unknown> | null = null
let actionError: Record<string, unknown> | null = null
try {
  const page = await loginAs(context, 'QA-SHUT0405-PAYROLL', config)
  await gotoScreen(page, 'P-2', {}, { config })
  try {
    // Exactly one recompute action. The selected free-date cycle is the same cycle as sequence 1.
    actionResult = await p2.runPayCycle(page, { cycleId: world.cycle.id, stage: 'audit' }, {
      config, evidence: 'shot', evidenceKey: 'stage2-p2-shut0405-cycle-sequence2',
    }) as unknown as Record<string, unknown>
  } catch (error) {
    const value = error as { name?: unknown; kind?: unknown; payload?: unknown }
    actionError = { name: typeof value.name === 'string' ? value.name : 'UnknownError',
      kind: typeof value.kind === 'string' ? value.kind : null,
      message: error instanceof Error ? error.message : String(error), payload: value.payload ?? null }
    await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p2-shut0405-cycle-sequence2-error.png'), fullPage: true }).catch(() => undefined)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const peopleIds = world.people.map(person => `'${person.personId.replaceAll("'", "''")}'`).join(',')
const afterRaw = readonlyQuery(`
  WITH runs AS (SELECT r.id,r.pay_cycle_id,r.sequence,r.version_kind,r.status,r.started_at,r.computed_at
    FROM payroll_run r WHERE r.pay_cycle_id='${cycleId}'),
  slips AS (SELECT ps.id AS payslip_id,ps.payroll_run_id,ps.person_id,ps.employment_contract_id,trim(ps.period_ref) AS period,
    ps.is_person_primary,ps.status,ps.halt_reason,ps.gross,ps.deductions,ps.net,p.master_job_number AS job_number,
    COALESCE((SELECT json_agg(json_build_object('id',pl.id,'lineType',pl.line_type,'hourClass',pl.hour_class,
      'quantitySeconds',pl.quantity_seconds,'quantity',pl.quantity::text,'unitRate',pl.unit_rate::text,'exactAmount',pl.exact_amount::text,
      'amount',pl.amount::text,'payable',pl.payable,'sourceStatus',pl.source_status,'ruleId',pl.rule_id,'ruleSetId',pl.rule_set_id,
      'ruleSetVersion',pl.rule_set_version,'adjustmentStatus',pl.adjustment_status,'settlementCategory',sc.name_ar,'sequence',pl.sequence)
      ORDER BY pl.sequence) FROM payslip_line pl LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id WHERE pl.payslip_id=ps.id),'[]'::json) AS lines
    FROM payslip ps JOIN person p ON p.id=ps.person_id WHERE ps.payroll_run_id IN (SELECT id FROM runs)),
  seq2 AS (SELECT * FROM slips WHERE payroll_run_id=(SELECT id FROM runs WHERE sequence=2 ORDER BY started_at DESC LIMIT 1))
  SELECT json_build_object('database',current_database(),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'payCycleId',pay_cycle_id,'sequence',sequence,'versionKind',version_kind,
      'status',status,'startedAt',started_at,'computedAt',computed_at) ORDER BY sequence) FROM runs),'[]'::json),
    'sequence2Slips',COALESCE((SELECT json_agg(json_build_object('payslipId',payslip_id,'runId',payroll_run_id,'personId',person_id,
      'jobNumber',job_number,'contractId',employment_contract_id,'period',period,'isPersonPrimary',is_person_primary,
      'status',status,'haltReason',halt_reason,'gross',gross::text,'deductions',deductions::text,'net',net::text,'lines',lines)
      ORDER BY job_number,period,employment_contract_id) FROM seq2),'[]'::json),
    'sequence2SlipCount',(SELECT count(*)::int FROM seq2),
    'sequence2Halves',COALESCE((SELECT json_agg(json_build_object('period',h.period,'slips',h.slips,'people',h.people,'halted',h.halted,
      'gross',h.gross,'deductions',h.deductions,'net',h.net) ORDER BY h.period)
      FROM (SELECT period,count(*)::int AS slips,count(DISTINCT person_id)::int AS people,
        count(*) FILTER (WHERE status='halted' OR halt_reason IS NOT NULL)::int AS halted,
        COALESCE(sum(gross),0)::text AS gross,COALESCE(sum(deductions),0)::text AS deductions,COALESCE(sum(net),0)::text AS net
        FROM seq2 GROUP BY period) h),'[]'::json),
    'sequence2HaltedPayslips',COALESCE((SELECT json_agg(json_build_object('personId',person_id,'jobNumber',job_number,
      'period',period,'status',status,'haltReason',halt_reason) ORDER BY job_number,period) FROM seq2
      WHERE status='halted' OR halt_reason IS NOT NULL),'[]'::json),
    'p7Lines',COALESCE((SELECT json_agg(json_build_object('id',pl.id,'personId',ps.person_id,'period',trim(ps.period_ref),
      'runSequence',r.sequence,'runId',r.id,'amount',pl.amount::text,'requestedAmount',pl.adjustment_request->>'amount',
      'targetPeriod',pl.adjustment_request->>'target_period','category',sc.name_ar,'status',pl.adjustment_status,'payable',pl.payable,
      'proposedBy',maker.login,'approvedBy',checker.login) ORDER BY p.master_job_number,r.sequence)
      FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN payroll_run r ON r.id=ps.payroll_run_id
        JOIN person p ON p.id=ps.person_id LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
        LEFT JOIN user_account maker ON maker.id=pl.adjustment_proposed_by LEFT JOIN user_account checker ON checker.id=pl.adjustment_approved_by
      WHERE r.pay_cycle_id='${cycleId}' AND pl.id IN (${p7Ids}) AND pl.line_type='settlement_component'),'[]'::json),
    'advanceInstallments',COALESCE((SELECT json_agg(json_build_object('personId',p.id,'jobNumber',p.master_job_number,
      'advanceId',a.id,'amount',ai.amount::text,'duePeriod',btrim(ai.due_period::text),'postedPayslipLineId',ai.posted_payslip_line_id,
      'lineType',pl.line_type,'lineAmount',pl.amount::text,'payslipId',ps.id,'payslipPeriod',trim(ps.period_ref),
      'runId',pr.id,'runSequence',pr.sequence,'payslipStatus',ps.status,'runStatus',pr.status)
      ORDER BY p.master_job_number,ai.sequence,a.id) FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id
      JOIN person p ON p.id=a.person_id LEFT JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id
      LEFT JOIN payslip ps ON ps.id=pl.payslip_id LEFT JOIN payroll_run pr ON pr.id=ps.payroll_run_id
      WHERE p.id IN (${peopleIds}) AND ai.due_period='2026-05'),'[]'::json)
  )::text
`, { name: 'stage2-shut0405-p2-seq2-after-readback', config })
type Slip = { payslipId: string; runId: string; personId: string; jobNumber: string; contractId: string; period: string;
  isPersonPrimary: boolean; status: string; haltReason: string | null; gross: string; deductions: string; net: string
  lines: Array<Record<string, any>> }
type After = { database: string; runs: Array<Record<string, any>>; sequence2Slips: Slip[]; sequence2SlipCount: number
  sequence2Halves: Array<Record<string, any>>; sequence2HaltedPayslips: Array<Record<string, any>>
  p7Lines: Array<Record<string, any>>; advanceInstallments: Array<Record<string, any>> }
const after = JSON.parse(afterRaw.result.trim()) as After
const slips: Array<Slip & { alias: string }> = after.sequence2Slips.map(slip => ({ ...slip, alias: aliasByPersonId.get(slip.personId) ?? 'unmapped' }))
const haltedPayslips: Array<Record<string, any>> = after.sequence2HaltedPayslips.map(slip => ({ ...slip,
  alias: aliasByPersonId.get(String(slip.personId ?? '')) ?? 'unmapped' }))
const p7Lines: Array<Record<string, any>> = after.p7Lines.map(line => ({ ...line, alias: aliasByPersonId.get(String(line.personId ?? '')) ?? 'unmapped' }))
const p7Sequence1Lines = p7Lines.filter(line => line.runSequence === 1)
const p7Sequence2Lines = p7Lines.filter(line => line.runSequence === 2)
const run2 = after.runs.find(run => run.sequence === 2) ?? null
const expectedPeriods = ['2026-04', '2026-05']
const periods = after.sequence2Halves.map(half => String(half.period)).sort()
const bothHalvesPriced = expectedPeriods.every(period => periods.includes(period))
const postedAdvances = after.advanceInstallments.filter(row => row.postedPayslipLineId !== null)
const postedAdvancesSeq1 = postedAdvances.filter(row => row.runSequence === 1)
const postedAdvancesSeq2 = postedAdvances.filter(row => row.runSequence === 2)
const advanceTotalCents = after.advanceInstallments.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0)
const postedAdvanceCents = postedAdvances.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0)
const staleP7Sequence1Count = p7Sequence1Lines.filter(line => line.payable === true).length
const stopReason = actionError ? 'The sequence-2 P-2 screen/action returned a refusal or failed; no retry.'
  : after.runs.length !== 2 ? `Expected exactly two cycle run sequences; found ${after.runs.length}.`
    : run2?.status !== 'completed' ? `Sequence 2 ended with status ${String(run2?.status ?? 'unknown')}.`
      : !bothHalvesPriced ? `Sequence 2 did not price both halves; observed ${periods.join(',') || 'none'}.`
        : haltedPayslips.length ? 'One or more sequence-2 contract/half slips halted.' : null
const report = { database: config.expectedDb, actor: 'QA-SHUT0405-PAYROLL / legal-entity scoped payroll accountant',
  cycleId: world.cycle.id, priorRun, callsToP2CycleAction: 1, before, actionResult, actionError, runs: after.runs,
  sequence2Run: run2, sequence2SlipCount: slips.length, sequence2Slips: slips, sequence2Halves: after.sequence2Halves,
  bothHalvesPriced, sequence2HaltedPayslips: haltedPayslips, p7Lines, p7Sequence1Lines, p7Sequence2Lines,
  p7Sequence1PayableLineCount: staleP7Sequence1Count, p7Sequence2LineCount: p7Sequence2Lines.length,
  advanceInstallments: after.advanceInstallments.map(row => ({ ...row, alias: aliasByPersonId.get(String(row.personId)) ?? 'unmapped' })),
  advanceInstallmentCount: after.advanceInstallments.length, advanceInstallmentTotal: (advanceTotalCents / 100).toFixed(2),
  advancePostedCount: postedAdvances.length, advancePostedTotal: (postedAdvanceCents / 100).toFixed(2),
  advancesPostedOnSequence1: postedAdvancesSeq1.length, advancesPostedOnSequence2: postedAdvancesSeq2.length,
  stopReason, sqlEvidence: [beforeRaw.path, afterRaw.path] }
writeFileSync(markerPath, `${JSON.stringify({ database: config.expectedDb, cycleId: world.cycle.id, priorRunId: priorRun.id,
  state: 'attempted', calls: 1, sequence2RunId: run2?.id ?? null, runCount: after.runs.length,
  writtenAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
mkdirSync(path.join(runDir, 'system'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'system/payslips.json'), `${JSON.stringify({ database: config.expectedDb, cycleId: world.cycle.id,
  sequence: run2?.sequence ?? null, run: run2, slipCount: slips.length, slips, halves: after.sequence2Halves,
  haltedPayslips, p7Lines, p7Sequence1PayableLineCount: staleP7Sequence1Count,
  advanceInstallmentCount: after.advanceInstallments.length, advanceInstallmentTotal: report.advanceInstallmentTotal,
  advancePostedCount: postedAdvances.length, advancePostedTotal: report.advancePostedTotal,
  advancesPostedOnSequence1: postedAdvancesSeq1.length, advancesPostedOnSequence2: postedAdvancesSeq2.length,
  sqlEvidence: afterRaw.path }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, callsToP2CycleAction: 1, actionError, runCount: after.runs.length,
  sequence2Run: run2, slips: slips.length, halves: after.sequence2Halves, bothHalvesPriced, haltedPayslips,
  p7Sequence1LineCount: p7Sequence1Lines.length, p7Sequence1PayableLineCount: staleP7Sequence1Count,
  p7Sequence2LineCount: p7Sequence2Lines.length, advanceInstallments: after.advanceInstallments.length,
  advancesPostedOnSequence1: postedAdvancesSeq1.length, advancesPostedOnSequence2: postedAdvancesSeq2.length,
  advancePostedTotal: report.advancePostedTotal, stopReason, sqlEvidence: report.sqlEvidence })}\n`)
if (after.database !== config.expectedDb || after.runs.length > 2 || (run2 && run2.payCycleId !== world.cycle.id)) {
  throw new HarnessError('DATABASE', `SHUT0405 sequence-2 readback mismatch: ${JSON.stringify({ runCount: after.runs.length, run2 })}.`)
}

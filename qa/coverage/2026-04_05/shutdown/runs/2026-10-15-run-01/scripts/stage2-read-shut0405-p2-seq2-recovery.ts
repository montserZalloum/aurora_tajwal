import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 P-2 recovery readback requires the guarded working DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const markerPath = path.join(runDir, 'data/stage2-shut0405-p2-seq2-marker.json')
const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as { database: string; cycleId: string; priorRunId: string; [key: string]: unknown }
if (marker.database !== config.expectedDb) throw new HarnessError('CONFIGURATION', 'SHUT0405 P-2 recovery marker names a different database.')
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string }>; cycle: { id: string }
}
const p7 = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-p7-lines.json'), 'utf8')) as {
  entered: Array<{ alias: string; lineId: string }>; finalReadback: Array<Record<string, any>>
}
if (world.cycle.id !== marker.cycleId || !p7.entered.length) throw new HarnessError('CONFIGURATION', 'SHUT0405 recovery inputs do not match the recorded one-shot P-2 attempt.')
const cycleId = world.cycle.id.replaceAll("'", "''")
const p7Ids = p7.entered.map(row => `'${row.lineId.replaceAll("'", "''")}'`).join(',')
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
`, { name: 'stage2-shut0405-p2-seq2-recovery-readback', config })
const after = JSON.parse(afterRaw.result.trim()) as {
  database: string; runs: Array<Record<string, any>>; sequence2Slips: Array<Record<string, any>>; sequence2SlipCount: number
  sequence2Halves: Array<Record<string, any>>; sequence2HaltedPayslips: Array<Record<string, any>>
  p7Lines: Array<Record<string, any>>; advanceInstallments: Array<Record<string, any>>
}
const aliasByPersonId = new Map(world.people.map(person => [person.personId, person.alias]))
const slips: Array<Record<string, any>> = after.sequence2Slips.map(slip => ({ ...slip, alias: aliasByPersonId.get(String(slip.personId)) ?? 'unmapped' }))
const haltedPayslips: Array<Record<string, any>> = after.sequence2HaltedPayslips.map(slip => ({ ...slip, alias: aliasByPersonId.get(String(slip.personId)) ?? 'unmapped' }))
const p7Lines: Array<Record<string, any>> = after.p7Lines.map(line => ({ ...line, alias: aliasByPersonId.get(String(line.personId)) ?? 'unmapped' }))
const p7Sequence1Lines = p7Lines.filter(line => line.runSequence === 1)
const p7Category = String((p7.finalReadback[0] as Record<string, any> | undefined)?.category ?? '')
const p7Sequence2Lines: Array<Record<string, any>> = slips.flatMap(slip => (slip.lines ?? [])
  .filter((line: Record<string, any>) => line.lineType === 'settlement_component' && line.settlementCategory === p7Category)
  .map((line: Record<string, any>) => ({ ...line, alias: slip.alias, personId: slip.personId, period: slip.period,
    runId: slip.runId, runSequence: 2 })))
const p7Sequence2Mismatches = (p7.finalReadback as Array<Record<string, any>>).filter(expected => {
  const line = p7Sequence2Lines.find(candidate => candidate.alias === expected.alias)
  return !line || line.period !== expected.period || line.adjustmentStatus !== 'approved' || line.payable !== true
    || Number(line.amount).toFixed(4) !== Number(expected.amount).toFixed(4)
})
const sequence2Run = after.runs.find(run => run.sequence === 2) ?? null
const expectedPeriods = ['2026-04', '2026-05']
const periods = after.sequence2Halves.map(half => String(half.period)).sort()
const bothHalvesPriced = expectedPeriods.every(period => periods.includes(period))
const postedAdvances = after.advanceInstallments.filter(row => row.postedPayslipLineId !== null)
const postedAdvancesSeq1 = postedAdvances.filter(row => row.runSequence === 1)
const postedAdvancesSeq2 = postedAdvances.filter(row => row.runSequence === 2)
const advanceTotalCents = after.advanceInstallments.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0)
const postedAdvanceCents = postedAdvances.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0)
const staleP7Sequence1Count = p7Sequence1Lines.filter(line => line.payable === true).length
const stopReason = after.runs.length !== 2 ? `Expected exactly two cycle run sequences; found ${after.runs.length}.`
  : sequence2Run?.status !== 'completed' ? `Sequence 2 ended with status ${String(sequence2Run?.status ?? 'unknown')}.`
    : !bothHalvesPriced ? `Sequence 2 did not price both halves; observed ${periods.join(',') || 'none'}.`
      : haltedPayslips.length ? 'One or more sequence-2 contract/half slips halted.' : null
const report = { database: config.expectedDb, readbackOnly: true, cycleId: world.cycle.id, priorRunId: marker.priorRunId,
  oneShotMarker: marker, runs: after.runs, sequence2Run, sequence2SlipCount: slips.length, sequence2Slips: slips,
  sequence2Halves: after.sequence2Halves, bothHalvesPriced, sequence2HaltedPayslips: haltedPayslips,
  p7Lines, p7Sequence1Lines, p7Sequence2Lines, p7Sequence1PayableLineCount: staleP7Sequence1Count,
  p7Sequence1Interpretation: 'Sequence 1 is immutable historical audit output; current approved deduction copies are read from sequence 2 below.',
  p7Sequence2LineCount: p7Sequence2Lines.length, p7Sequence2Mismatches,
  advanceInstallments: after.advanceInstallments.map(row => ({ ...row, alias: aliasByPersonId.get(String(row.personId)) ?? 'unmapped' })),
  advanceInstallmentCount: after.advanceInstallments.length, advanceInstallmentTotal: (advanceTotalCents / 100).toFixed(2),
  advancePostedCount: postedAdvances.length, advancePostedTotal: (postedAdvanceCents / 100).toFixed(2),
  advancesPostedOnSequence1: postedAdvancesSeq1.length, advancesPostedOnSequence2: postedAdvancesSeq2.length,
  stopReason, sqlEvidence: afterRaw.path }
const outputPath = path.join(runDir, 'data/stage2-shut0405-p2-seq2-run.json')
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
writeFileSync(path.join(runDir, 'system/payslips.json'), `${JSON.stringify({ database: config.expectedDb, cycleId: world.cycle.id,
  sequence: sequence2Run?.sequence ?? null, run: sequence2Run, slipCount: slips.length, slips, halves: after.sequence2Halves,
  haltedPayslips, p7Lines, p7Sequence1Lines, p7Sequence2Lines, p7Sequence1PayableLineCount: staleP7Sequence1Count,
  p7Sequence2Mismatches,
  advanceInstallmentCount: after.advanceInstallments.length, advanceInstallmentTotal: report.advanceInstallmentTotal,
  advancePostedCount: postedAdvances.length, advancePostedTotal: report.advancePostedTotal,
  advancesPostedOnSequence1: postedAdvancesSeq1.length, advancesPostedOnSequence2: postedAdvancesSeq2.length,
  sqlEvidence: afterRaw.path }, null, 2)}\n`, { mode: 0o600 })
writeFileSync(markerPath, `${JSON.stringify({ ...marker, state: 'attempted_readback_complete', observedRuns: after.runs.map(run => ({ id: run.id, sequence: run.sequence, status: run.status })),
  readbackAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, readbackOnly: true, runs: after.runs, sequence2Slips: slips.length,
  halves: after.sequence2Halves, bothHalvesPriced, haltedPayslips, p7Sequence1PayableLineCount: staleP7Sequence1Count,
  p7Sequence2LineCount: p7Sequence2Lines.length, advanceInstallments: after.advanceInstallments.length,
  advancesPostedOnSequence1: postedAdvancesSeq1.length, advancesPostedOnSequence2: postedAdvancesSeq2.length,
  advancePostedTotal: report.advancePostedTotal, stopReason, sqlEvidence: afterRaw.path })}\n`)

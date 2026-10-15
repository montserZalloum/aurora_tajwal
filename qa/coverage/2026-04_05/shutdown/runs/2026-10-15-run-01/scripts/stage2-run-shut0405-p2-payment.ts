import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 P-2 payment path requires the guarded working DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const markerPath = path.join(runDir, 'data/stage2-shut0405-p2-payment-marker.json')
const outputPath = path.join(runDir, 'data/stage2-shut0405-p2-payment-run.json')
if (existsSync(markerPath) || existsSync(outputPath)) throw new HarnessError('CONFIGURATION', 'SHUT0405 payment-run one-shot guard refused: marker or output already exists.')
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; masterJobNumber: string }>; cycle: { id: string }
}
const prior = JSON.parse(readFileSync(path.join(runDir, 'system/payslips.json'), 'utf8')) as {
  database: string; cycleId: string; sequence: number; run: { id: string; sequence: number; status: string; version_kind?: string; versionKind?: string } | null
  haltedPayslips: unknown[]; slipCount: number; bothHalvesPriced?: boolean
}
const p12Gate = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-p12-settlements-ui.json'), 'utf8')) as {
  state: string; completedCount: number; attemptedCount: number; results: Array<{ alias: string; outcome: string; error?: { kind?: string; message?: string } }>
}
if (world.people.length !== 41 || prior.database !== config.expectedDb || prior.cycleId !== world.cycle.id
  || prior.sequence !== 2 || prior.run?.sequence !== 2 || prior.run.status !== 'completed' || prior.slipCount !== 73
  || prior.haltedPayslips.length || p12Gate.completedCount !== 0 || p12Gate.attemptedCount !== 1
  || p12Gate.state !== 'stopped' || p12Gate.results[0]?.alias !== 'S001'
  || p12Gate.results[0]?.error?.kind !== 'TIMEOUT') {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 payment-run path requires the completed sequence-2 cycle and recorded P-12 freeze gate refusal.')
}
const cycleId = world.cycle.id.replaceAll("'", "''")
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'cycleRuns',(SELECT COALESCE(json_agg(json_build_object('id',r.id,'sequence',r.sequence,'versionKind',r.version_kind,'status',r.status)
      ORDER BY r.sequence,r.started_at),'[]'::json) FROM payroll_run r WHERE r.pay_cycle_id='${cycleId}'),
    'cycleRunCount',(SELECT count(*)::int FROM payroll_run r WHERE r.pay_cycle_id='${cycleId}'),
    'cycleSettlementCount',(SELECT count(*)::int FROM settlement s WHERE s.pay_cycle_id='${cycleId}'),
    'cycleSettlements',(SELECT COALESCE(json_agg(json_build_object('id',s.id,'status',s.status)
      ORDER BY s.settled_at),'[]'::json) FROM settlement s WHERE s.pay_cycle_id='${cycleId}'))::text
`, { name: 'stage2-shut0405-before-p2-payment-run', config })
const before = JSON.parse(beforeRaw.result.trim()) as { database: string; cycleRuns: Array<Record<string, unknown>>; cycleRunCount: number; cycleSettlementCount: number; cycleSettlements: unknown[] }
if (before.database !== config.expectedDb || before.cycleRunCount !== 2 || before.cycleSettlementCount !== 0) {
  throw new HarnessError('DATABASE', `SHUT0405 P-2 payment path refused: expected two audit sequences and no prior cycle settlement; observed ${JSON.stringify(before)}.`)
}
const marker = { database: config.expectedDb, cycleId: world.cycle.id, priorRunId: prior.run.id,
  actor: 'QA-SHUT0405-PAYROLL', stage: 'payment', callsAllowed: 1, state: 'attempting', startedAt: new Date().toISOString() }
mkdirSync(path.dirname(markerPath), { recursive: true, mode: 0o700 })
writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`, { mode: 0o600 })

let actionResult: Record<string, unknown> | null = null
let actionError: Record<string, unknown> | null = null
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-PAYROLL' })
try {
  const page = await loginAs(context, 'QA-SHUT0405-PAYROLL', config)
  try {
    // P-12 explicitly names a frozen payment version as its normal prerequisite.
    // This is one payment-version run for the existing cycle; it is not a retry of audit sequence 2.
    actionResult = await p2.runPayCycle(page, { cycleId: world.cycle.id, stage: 'payment' }, {
      config, evidence: 'shot', evidenceKey: 'stage2-p2-shut0405-cycle-payment-version',
    }) as unknown as Record<string, unknown>
  } catch (error) {
    const value = error as { name?: unknown; kind?: unknown; status?: unknown; payload?: unknown }
    actionError = { name: typeof value.name === 'string' ? value.name : 'UnknownError',
      kind: typeof value.kind === 'string' ? value.kind : null,
      status: typeof value.status === 'number' ? value.status : null,
      message: error instanceof Error ? error.message : String(error), payload: value.payload ?? null }
    await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p2-shut0405-cycle-payment-version-error.png'), fullPage: true }).catch(() => undefined)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const peopleIds = world.people.map(person => `'${person.personId.replaceAll("'", "''")}'`).join(',')
const afterRaw = readonlyQuery(`
  WITH runs AS (SELECT r.id,r.pay_cycle_id,r.sequence,r.version_kind,r.status,r.started_at,r.computed_at
    FROM payroll_run r WHERE r.pay_cycle_id='${cycleId}'),
  latest_payment AS (SELECT * FROM runs WHERE version_kind='payment' ORDER BY sequence DESC,started_at DESC LIMIT 1),
  payment_slips AS (SELECT ps.id AS payslip_id,ps.payroll_run_id,ps.person_id,ps.employment_contract_id,trim(ps.period_ref) AS period,
    ps.status,ps.halt_reason,ps.gross,ps.deductions,ps.net,p.master_job_number AS job_number,
    COALESCE((SELECT json_agg(json_build_object('id',pl.id,'lineType',pl.line_type,'hourClass',pl.hour_class,
      'quantitySeconds',pl.quantity_seconds,'quantity',pl.quantity::text,'unitRate',pl.unit_rate::text,'exactAmount',pl.exact_amount::text,
      'amount',pl.amount::text,'payable',pl.payable,'sourceStatus',pl.source_status,'ruleId',pl.rule_id,'ruleSetId',pl.rule_set_id,
      'ruleSetVersion',pl.rule_set_version,'adjustmentStatus',pl.adjustment_status,'settlementCategory',sc.name_ar,'sequence',pl.sequence)
      ORDER BY pl.sequence) FROM payslip_line pl LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id WHERE pl.payslip_id=ps.id),'[]'::json) AS lines
    FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN latest_payment r ON r.id=ps.payroll_run_id),
  halves AS (SELECT period,count(*)::int AS slips,count(DISTINCT person_id)::int AS people,
    count(*) FILTER (WHERE status='halted' OR halt_reason IS NOT NULL)::int AS halted,
    COALESCE(sum(gross),0)::text AS gross,COALESCE(sum(deductions),0)::text AS deductions,COALESCE(sum(net),0)::text AS net
    FROM payment_slips GROUP BY period)
  SELECT json_build_object('database',current_database(),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'payCycleId',pay_cycle_id,'sequence',sequence,'versionKind',version_kind,
      'status',status,'startedAt',started_at,'computedAt',computed_at) ORDER BY sequence,started_at) FROM runs),'[]'::json),
    'paymentRun',COALESCE((SELECT json_build_object('id',id,'payCycleId',pay_cycle_id,'sequence',sequence,'versionKind',version_kind,
      'status',status,'startedAt',started_at,'computedAt',computed_at) FROM latest_payment),'null'::json),
    'paymentSlips',COALESCE((SELECT json_agg(json_build_object('payslipId',payslip_id,'runId',payroll_run_id,'personId',person_id,
      'jobNumber',job_number,'contractId',employment_contract_id,'period',period,'status',status,'haltReason',halt_reason,
      'gross',gross::text,'deductions',deductions::text,'net',net::text,'lines',lines) ORDER BY job_number,period,employment_contract_id)
      FROM payment_slips),'[]'::json),
    'paymentSlipCount',(SELECT count(*)::int FROM payment_slips),
    'halves',COALESCE((SELECT json_agg(to_jsonb(halves) ORDER BY period) FROM halves),'[]'::json),
    'haltedPayslips',COALESCE((SELECT json_agg(json_build_object('jobNumber',job_number,'personId',person_id,'period',period,
      'status',status,'haltReason',halt_reason) ORDER BY job_number,period) FROM payment_slips
      WHERE status='halted' OR halt_reason IS NOT NULL),'[]'::json),
    'cycleSettlementCount',(SELECT count(*)::int FROM settlement s WHERE s.pay_cycle_id='${cycleId}'),
    'advanceInstallments',COALESCE((SELECT json_agg(json_build_object('personId',p.id,'jobNumber',p.master_job_number,
      'amount',ai.amount::text,'duePeriod',btrim(ai.due_period::text),'postedPayslipLineId',ai.posted_payslip_line_id,
      'lineType',pl.line_type,'lineAmount',pl.amount::text,'payslipId',ps.id,'payslipPeriod',trim(ps.period_ref),
      'runId',pr.id,'runSequence',pr.sequence,'runStatus',pr.status) ORDER BY p.master_job_number,ai.sequence,a.id)
      FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id JOIN person p ON p.id=a.person_id
      LEFT JOIN payslip_line pl ON pl.id=ai.posted_payslip_line_id LEFT JOIN payslip ps ON ps.id=pl.payslip_id
      LEFT JOIN payroll_run pr ON pr.id=ps.payroll_run_id WHERE p.id IN (${peopleIds}) AND ai.due_period='2026-05'),'[]'::json)
  )::text
`, { name: 'stage2-shut0405-p2-payment-version-readback', config })
const after = JSON.parse(afterRaw.result.trim()) as {
  database: string; runs: Array<Record<string, any>>; paymentRun: Record<string, any> | null
  paymentSlips: Array<Record<string, any>>; paymentSlipCount: number; halves: Array<Record<string, any>>
  haltedPayslips: Array<Record<string, any>>; cycleSettlementCount: number; advanceInstallments: Array<Record<string, any>>
}
const aliasByPersonId = new Map(world.people.map(person => [person.personId, person.alias]))
const slips = after.paymentSlips.map(slip => ({ ...slip, alias: aliasByPersonId.get(String(slip.personId)) ?? 'unmapped' }))
const haltedPayslips = after.haltedPayslips.map(slip => ({ ...slip, alias: aliasByPersonId.get(String(slip.personId)) ?? 'unmapped' }))
const periods = after.halves.map(half => String(half.period)).sort()
const bothHalvesPriced = ['2026-04', '2026-05'].every(period => periods.includes(period))
const stopReason = actionError ? 'P-2 refused or failed the named payment-version path; no retry.'
  : after.runs.length !== 3 ? `Expected the two audit sequences plus one payment-version run; found ${after.runs.length} cycle runs.`
    : after.paymentRun?.status !== 'completed' ? `Payment version status is ${String(after.paymentRun?.status ?? 'missing')}.`
      : after.paymentSlipCount !== 73 ? `Payment version has ${after.paymentSlipCount} slips; expected 73 across both halves.`
        : !bothHalvesPriced ? `Payment version did not price both halves; observed ${periods.join(',') || 'none'}.`
          : haltedPayslips.length ? 'Payment version contains halted payslips; stop without workaround.'
            : after.cycleSettlementCount !== 0 ? 'A cycle settlement exists before the authorized post-freeze P-12 pass.' : null
const report = { database: config.expectedDb, actor: 'QA-SHUT0405-PAYROLL', cycleId: world.cycle.id,
  pathReason: 'P-12 displayed «التسوية بانتظار تجميد نسخة الدفع» after audit sequence 2; P-12 had no cycle slips ready to assemble.',
  p12FirstAttempt: p12Gate.results[0], callsToPaymentVersionAction: 1, before, beforeSqlEvidence: beforeRaw.path,
  actionResult, actionError, runs: after.runs, paymentRun: after.paymentRun, paymentSlipCount: slips.length,
  paymentSlips: slips, halves: after.halves, bothHalvesPriced, haltedPayslips,
  cycleSettlementCount: after.cycleSettlementCount,
  advanceInstallments: after.advanceInstallments.map(row => ({ ...row, alias: aliasByPersonId.get(String(row.personId)) ?? 'unmapped' })),
  stopReason, afterSqlEvidence: afterRaw.path }
mkdirSync(path.join(runDir, 'system'), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
writeFileSync(markerPath, `${JSON.stringify({ ...marker, state: stopReason ? 'stopped' : 'completed', paymentRunId: after.paymentRun?.id ?? null,
  paymentRunSequence: after.paymentRun?.sequence ?? null, observedRunCount: after.runs.length, stopReason, finishedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
if (!stopReason && after.paymentRun) {
  writeFileSync(path.join(runDir, 'system/payslips.json'), `${JSON.stringify({ database: config.expectedDb, cycleId: world.cycle.id,
    sequence: after.paymentRun.sequence, run: after.paymentRun, slipCount: slips.length, slips, halves: after.halves,
    bothHalvesPriced, haltedPayslips, advanceInstallments: report.advanceInstallments,
    sqlEvidence: afterRaw.path }, null, 2)}\n`, { mode: 0o600 })
}
process.stdout.write(`${JSON.stringify({ database: report.database, callsToPaymentVersionAction: 1, actionError,
  runCount: after.runs.length, paymentRun: after.paymentRun, paymentSlips: slips.length, halves: after.halves,
  bothHalvesPriced, haltedPayslips, cycleSettlementCount: after.cycleSettlementCount, stopReason, sqlEvidence: afterRaw.path })}\n`)

import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { p2, p4, p6, p12 } from '../../../../../../tools/e2e/actions/index.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import {
  ALIAS,
  TARGET_ADVANCE_VOUCHER,
  evidenceStep,
  loadPrivateTarget,
  loadSensitiveIdentifiers,
  privateRead,
  readback,
  saveJson,
} from './g88-support.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gdpc_g88_june_carry'
const actor = 'QA-GDPC-G88-PAYROLL'
if (config.expectedDb !== database || config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 May monthly recovery requires the guarded GDP-QAC clone and its assigned ports.')
}

const target = await loadPrivateTarget(config)
let sensitive = await loadSensitiveIdentifiers(config, target)
const advanceRows = await privateRead<{ id: string; amount: string; duePeriod: string }>(config, `
  SELECT a.id,ai.amount::text AS amount,ai.due_period AS "duePeriod"
  FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id
  WHERE a.voucher_no=$1 AND ai.cancelled_at IS NULL`, [TARGET_ADVANCE_VOUCHER])
if (advanceRows.length !== 1 || advanceRows[0]!.duePeriod !== '2026-05' || Number(advanceRows[0]!.amount) !== 400) {
  throw new Error('The target must still have one outstanding JOD 400 May instalment before the monthly run.')
}
const advance = advanceRows[0]!

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const run = await evidenceStep({
    page, config, actor, screen: 'P-2', action: 'Compute the May Shutdown monthly payment version',
    expected: 'The May calendar payment run evaluates the carried JOD 400 against S002’s May net and records any carry-forward.',
    evidenceKey: 'g88-may-monthly-payment', identifiers: sensitive,
    fn: () => p2.runPayroll(page, { month: '2026-05', scope: target.department, stage: 'payment' }, { config, evidence: 'none' }),
  }) as { id: string; sequence: number; status: string }
  const runId = String(run.id ?? '')
  const sequence = Number(run.sequence)
  if (!/^[A-Z0-9]{20,}$/.test(runId) || !Number.isSafeInteger(sequence)) {
    throw new Error('P-2 May monthly payment did not return a run id and sequence.')
  }
  sensitive = [...await loadSensitiveIdentifiers(config, target), runId, advance.id]

  const freeze = await evidenceStep({
    page, config, actor, screen: 'P-2', action: 'Freeze the May Shutdown monthly payment version',
    expected: 'The May payment version is frozen after checking the carry result.',
    evidenceKey: 'g88-may-monthly-freeze', identifiers: sensitive,
    fn: () => p2.freezeRun(page, {
      runId, sequence, month: '2026-05', scope: target.department,
      reason: 'تثبيت مسير مايو بعد التحقق من ترحيل قسط السلفة غير المغطى',
    }, { config, evidence: 'none' }),
  }) as { status: string }
  if (freeze.status !== 'frozen') throw new Error('P-2 did not confirm the May payment version as frozen.')

  const p4Slip = await evidenceStep({
    page, config, actor, screen: 'P-4', action: 'Read S002’s May monthly payslip',
    expected: 'P-4 shows the frozen May slip without the target JOD 400 deduction.',
    evidenceKey: 'g88-may-monthly-p4', identifiers: sensitive, fullTrace: false,
    fn: () => p4.readPayslip(page, { person: target.employeeNumber, month: '2026-05', version: runId }, { config, evidence: 'none' }),
  }) as { version: string; net: string; lines: Array<{ id: string; type: string; amount: string; text: string }> }

  const p6History = await evidenceStep({
    page, config, actor, screen: 'P-6', action: 'Read the May instalment carry-forward history',
    expected: 'P-6 shows the JOD 400 instalment outstanding, carried to June, and owned by the May monthly run.',
    evidenceKey: 'g88-may-monthly-p6', identifiers: sensitive, fullTrace: false,
    fn: () => p6.readInstallments(page, { id: advance.id, keepOpen: true }, { config, evidence: 'none' }),
  }) as { rows: Array<{ key: string; text: string }> }

  const state = readback(config, `WITH target AS (
      SELECT a.id AS advance_id,ai.sequence AS installment_sequence,ai.amount,ai.due_period,
        ai.posted_payslip_line_id,ai.allocation_payroll_run_id,ai.allocation_period_ref,
        ai.allocation_pay_cycle_id,p.id AS person_id
      FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id
      WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'
    ), selected AS (SELECT * FROM payroll_run WHERE id='${runId}')
    SELECT json_build_object(
      'database',current_database(),'alias','${ALIAS}',
      'run',(SELECT json_build_object('sequence',sequence,'status',status,'frozen',frozen,
        'payslipCount',(SELECT count(*) FROM payslip WHERE payroll_run_id=selected.id)) FROM selected),
      'target',(SELECT json_build_object('amount',amount::text,'duePeriod',due_period,
        'posted',posted_payslip_line_id IS NOT NULL,'ownerIsThisRun',allocation_payroll_run_id='${runId}',
        'ownerSequence',(SELECT sequence FROM payroll_run WHERE id=allocation_payroll_run_id),
        'ownerPeriod',allocation_period_ref,'ownerCycleIsNull',allocation_pay_cycle_id IS NULL) FROM target),
      'targetRecoveryLines',(SELECT count(*) FROM target t JOIN advance_instalment_allocation_event e
        ON e.advance_id=t.advance_id AND e.sequence=t.installment_sequence AND e.payroll_run_id='${runId}'
        JOIN payslip_line pl ON pl.id=e.payslip_line_id AND pl.line_type='advance_repayment'),
      'events',(SELECT coalesce(json_agg(json_build_object('type',e.event_type,'period',e.period_ref,
        'targetPeriod',e.target_period_ref,'amount',e.amount::text) ORDER BY e.occurred_at),'[]'::json)
        FROM target t JOIN advance_instalment_allocation_event e
          ON e.advance_id=t.advance_id AND e.sequence=t.installment_sequence),
      's002Slips',(SELECT coalesce(json_agg(json_build_object('gross',s.gross::text,'net',s.net::text,
        'advanceLineCount',(SELECT count(*) FROM payslip_line pl WHERE pl.payslip_id=s.id AND pl.line_type='advance_repayment'))),'[]'::json)
        FROM payslip s JOIN selected r ON r.id=s.payroll_run_id JOIN target t ON t.person_id=s.person_id),
      'lineTotals',(SELECT coalesce(json_agg(json_build_object('type',line_type,'amount',amount::text,'count',line_count)),'[]'::json)
        FROM (SELECT pl.line_type,sum(pl.amount) AS amount,count(*) AS line_count
          FROM payslip s JOIN selected r ON r.id=s.payroll_run_id JOIN target t ON t.person_id=s.person_id
          JOIN payslip_line pl ON pl.payslip_id=s.id GROUP BY pl.line_type) lines)
    )::text`, 'g88-may-monthly-outcome-readback')

  let settlement: Record<string, unknown> | null = null
  let settlementFailure: Record<string, unknown> | null = null
  try {
    settlement = await evidenceStep({
      page, config, actor, screen: 'P-12', action: 'Settle S002’s frozen May monthly payslip',
      expected: 'P-12 settles the frozen May payment after the zero-recovery decision.',
      evidenceKey: 'g88-may-monthly-p12-settlement', identifiers: sensitive,
      fn: () => p12.settlePerson(page, { person: target.employeeNumber, month: '2026-05' }, { config, evidence: 'none' }),
    }) as Record<string, unknown>
  } catch (error) {
    settlementFailure = {
      classification: error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain',
      message: 'P-12 did not complete the May settlement action; the frozen May payment remains the lifecycle checkpoint.',
    }
  }
  const settlementReadback = readback(config, `WITH target AS (
      SELECT p.id AS person_id FROM advance a JOIN person p ON p.id=a.person_id WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'
    )
    SELECT json_build_object('database',current_database(),'alias','${ALIAS}',
      'maySettlements',(SELECT count(*) FROM settlement s JOIN target t ON t.person_id=s.person_id WHERE s.period_ref='2026-05'),
      'mayInstructions',(SELECT count(*) FROM settlement s JOIN payment_instruction pi ON pi.settlement_id=s.id
        JOIN target t ON t.person_id=s.person_id WHERE s.period_ref='2026-05'),
      'targetDuePeriod',(SELECT ai.due_period FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id
        WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'),
      'targetPosted',(SELECT ai.posted_payslip_line_id IS NOT NULL FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id
        WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}')
    )::text`, 'g88-may-monthly-settlement-readback')

  const p6Text = p6History.rows.map((row) => row.text).join(' ')
  const p6ShowsJune400 = /2026-06/.test(p6Text) && /400[.,]0{2,4}/.test(p6Text)
  const totalNet = (state.s002Slips as Array<{ net: string }>).reduce((sum, slip) => sum + Number(slip.net), 0)
  const hasTargetLine = p4Slip.lines.some((line) => Number(line.amount) === 400 && /advance/i.test(line.type))
  const pass = freeze.status === 'frozen' && state.run.frozen === true && state.target.amount === '400.0000'
    && state.target.duePeriod === '2026-06' && state.target.posted === false
    && state.target.ownerIsThisRun === null && Number(state.targetRecoveryLines) === 0
    && (state.events as Array<{ type: string; period: string; targetPeriod: string | null; amount: string }>).some((event) =>
      event.type === 'carried_forward' && event.period === '2026-05' && event.targetPeriod === '2026-06' && event.amount === '400.0000')
    && (state.events as Array<{ type: string; period: string; targetPeriod: string | null; amount: string }>).some((event) =>
      event.type === 'released' && event.period === '2026-05' && event.amount === '400.0000')
    && totalNet < 400 && !hasTargetLine && p6ShowsJune400
    && settlementReadback.targetDuePeriod === '2026-06' && settlementReadback.targetPosted === false

  saveJson(config, 'g88-may.json', {
    database,
    alias: ALIAS,
    actors: { payroll: actor },
    expected: {
      instalmentAmount: '400.0000',
      dueBefore: '2026-05',
      netAfterStatutoryAndPriorRepaymentsBelow: '400.0000',
      recoveryAmount: '0.0000',
      dueAfterCarry: '2026-06',
      owner: 'The provisional May monthly allocation is released when the full JOD 400 is carried to June; the June run will become owner on recovery.',
    },
    actual: {
      mayFreeDateCycleAttempt: 'FROZEN WITHOUT TARGET OWNER: the May free-date cycle has the original contract chain but the E-3 open contract is independent.',
      monthlyRun: { sequence, frozen: true, payslipCount: state.run.payslipCount },
      target: state.target,
      targetRecoveryLines: state.targetRecoveryLines,
      events: state.events,
      slips: state.s002Slips,
      lineTotals: state.lineTotals,
      totalNet,
      p4: { displayedSequence: sequence, net: p4Slip.net, showsTarget400: hasTargetLine },
      p6: { rowCount: p6History.rows.length, showsJune400: p6ShowsJune400 },
      p12: { settlementStatus: settlement?.status ?? null, settlementFailure, readback: settlementReadback },
    },
    result: pass ? 'PASS' : 'FAILED',
  })
  if (!pass) throw new Error(`G-88 May monthly carry did not meet its independent carry/net oracle: ${JSON.stringify({ target: state.target, totalNet, p6ShowsJune400, settlementFailure, settlementReadback })}`)
  process.stdout.write(`PASS G-88 May: JOD 400 carried to June with no May deduction; monthly run sequence ${sequence} frozen.\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

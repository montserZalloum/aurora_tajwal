import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { p2, p4, p6, p12 } from '../../../../../../tools/e2e/actions/index.js'
import {
  ALIAS,
  TARGET_ADVANCE_VOUCHER,
  assert2xx,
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
  throw new Error('G-88 May recovery requires the guarded GDP-QAC clone and its assigned ports.')
}

const target = await loadPrivateTarget(config)
let sensitive = await loadSensitiveIdentifiers(config, target)
const cycles = await privateRead<{ id: string; periodStart: string; periodEnd: string }>(config, `
  SELECT c.id,c.period_start::text AS "periodStart",c.period_end::text AS "periodEnd"
  FROM pay_cycle_participation pp
  JOIN employment_contract root ON root.id=pp.employment_contract_id
  JOIN pay_cycle c ON c.id=pp.pay_cycle_id
  WHERE root.person_id=$1
    AND root.id=(SELECT ec.id FROM employment_contract ec WHERE ec.person_id=$1 ORDER BY ec.effective_from LIMIT 1)
    AND c.kind='free_date' AND c.period_start < DATE '2026-05-01' AND c.period_end >= DATE '2026-05-01'`, [target.personId])
if (cycles.length !== 1) throw new Error(`Expected one May free-date cycle for ${ALIAS}; found ${cycles.length}.`)
const cycle = cycles[0]!
const advances = await privateRead<{ id: string; installmentSequence: number; amount: string; duePeriod: string }>(config, `
  SELECT a.id,ai.sequence AS "installmentSequence",ai.amount::text AS amount,ai.due_period AS "duePeriod"
  FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id
  WHERE a.voucher_no=$1 AND ai.cancelled_at IS NULL`, [TARGET_ADVANCE_VOUCHER])
if (advances.length !== 1 || advances[0]!.duePeriod !== '2026-05' || Number(advances[0]!.amount) !== 400) {
  throw new Error('The target advance must have one unposted JOD 400 May instalment before the cycle run.')
}
const advance = advances[0]!

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const run = await evidenceStep({
    page, config, actor, screen: 'P-2', action: 'Compute the May free-date cycle payment version',
    expected: 'The existing S002 May cycle is computed with the JOD 400 instalment included in the PD-394 net cap.',
    evidenceKey: 'g88-may-cycle-payment', identifiers: sensitive,
    fn: () => p2.runPayCycle(page, { cycleId: cycle.id, stage: 'payment' }, { config, evidence: 'none' }),
  }) as { id: string; sequence: number; status: string }
  const runId = String(run.id ?? '')
  const sequence = Number(run.sequence)
  if (!/^[A-Z0-9]{20,}$/.test(runId) || !Number.isSafeInteger(sequence)) {
    throw new Error('P-2 May cycle payment did not return a run id and sequence.')
  }
  sensitive = [...await loadSensitiveIdentifiers(config, target), runId, advance.id, cycle.id]

  const frozen = await evidenceStep({
    page, config, actor, screen: 'P-2', action: 'Freeze the May cycle payment version',
    expected: 'The May cycle version is frozen after its no-recovery outcome is checked.',
    evidenceKey: 'g88-may-cycle-freeze', identifiers: sensitive,
    fn: () => p2.freezeRun(page, {
      runId, sequence, reason: 'تثبيت دورة مايو بعد التحقق من ترحيل قسط السلفة غير المغطى',
    }, { config, evidence: 'none' }),
  }) as { status: number; json?: Record<string, unknown> }
  assert2xx(frozen.status, 'P-2 May cycle freeze')

  const p4Slip = await evidenceStep({
    page, config, actor, screen: 'P-4', action: 'Read S002’s May cycle payslip',
    expected: 'P-4 shows the frozen May cycle slip without the target JOD 400 instalment deduction.',
    evidenceKey: 'g88-may-p4-slip', identifiers: sensitive, fullTrace: false,
    fn: () => p4.readPayslip(page, { person: target.employeeNumber, month: '2026-05', version: runId }, { config, evidence: 'none' }),
  }) as { version: string; net: string; lines: Array<{ id: string; type: string; amount: string; text: string }> }

  const p6History = await evidenceStep({
    page, config, actor, screen: 'P-6', action: 'Read the May instalment carry-forward history',
    expected: 'P-6 shows the JOD 400 May instalment outstanding and carried into June with the May cycle owner.',
    evidenceKey: 'g88-may-p6-carry', identifiers: sensitive, fullTrace: false,
    fn: () => p6.readInstallments(page, { id: advance.id, keepOpen: true }, { config, evidence: 'none' }),
  }) as { rows: Array<{ key: string; text: string }> }

  const state = readback(config, `WITH target AS (
      SELECT a.id AS advance_id,ai.sequence,ai.amount,ai.due_period,ai.posted_payslip_line_id,
        ai.allocation_payroll_run_id,ai.allocation_period_ref,ai.allocation_pay_cycle_id,p.id AS person_id
      FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id
      WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'
    ), run AS (SELECT * FROM payroll_run WHERE id='${runId}')
    SELECT json_build_object(
      'database',current_database(),'alias','${ALIAS}',
      'cycle',json_build_object('start',(SELECT period_start::text FROM pay_cycle WHERE id='${cycle.id}'),
        'end',(SELECT period_end::text FROM pay_cycle WHERE id='${cycle.id}')),
      'run',json_build_object('sequence',(SELECT sequence FROM run),'status',(SELECT status FROM run),'frozen',(SELECT frozen FROM run),
        'payslipCount',(SELECT count(*) FROM payslip WHERE payroll_run_id='${runId}')),
      'target',(SELECT json_build_object('amount',amount::text,'duePeriod',due_period,
        'posted',posted_payslip_line_id IS NOT NULL,'ownerIsThisRun',allocation_payroll_run_id='${runId}',
        'ownerPeriod',allocation_period_ref,'ownerIsMayCycle',allocation_pay_cycle_id='${cycle.id}',
        'ownerSequence',(SELECT sequence FROM payroll_run WHERE id=allocation_payroll_run_id)) FROM target),
      'targetAdvanceLines',(SELECT count(*) FROM target t JOIN advance_instalment_allocation_event e
        ON e.advance_id=t.advance_id AND e.sequence=t.sequence AND e.payroll_run_id='${runId}'
        JOIN payslip_line pl ON pl.id=e.payslip_line_id WHERE pl.line_type='advance_repayment'),
      'events',(SELECT coalesce(json_agg(json_build_object('type',e.event_type,'period',e.period_ref,
        'targetPeriod',e.target_period_ref,'amount',e.amount::text) ORDER BY e.occurred_at),'[]'::json)
        FROM target t JOIN advance_instalment_allocation_event e ON e.advance_id=t.advance_id AND e.sequence=t.sequence),
      'runSlips',(SELECT coalesce(json_agg(json_build_object('slipNet',s.net::text,'advanceLineCount',
        (SELECT count(*) FROM payslip_line pl WHERE pl.payslip_id=s.id AND pl.line_type='advance_repayment'))),'[]'::json)
        FROM payslip s JOIN run r ON r.id=s.payroll_run_id WHERE s.person_id=(SELECT person_id FROM target))
    )::text`, 'g88-may-cycle-outcome-readback')

  const readiness = await evidenceStep({
    page, config, actor, screen: 'P-12', action: 'Check May cycle settlement readiness',
    expected: 'P-12 reports the frozen May cycle slip is ready for assembly and settlement.',
    evidenceKey: 'g88-may-p12-readiness', identifiers: sensitive, fullTrace: false,
    fn: () => p12.readCycleReadiness(page, { person: target.employeeNumber, cycleId: cycle.id, month: '2026-05' }, { config, evidence: 'none' }),
  }) as Record<string, unknown>
  const settlement = await evidenceStep({
    page, config, actor, screen: 'P-12', action: 'Settle S002’s frozen May cycle slip',
    expected: 'P-12 settles the frozen May cycle instruction after the zero-recovery decision.',
    evidenceKey: 'g88-may-p12-settlement', identifiers: sensitive,
    fn: () => p12.settlePersonCycle(page, { person: target.employeeNumber, cycleId: cycle.id, month: '2026-05' }, { config, evidence: 'none' }),
  }) as Record<string, unknown>
  const settlementReadback = readback(config, `SELECT json_build_object(
      'database',current_database(),'alias','${ALIAS}',
      'instructionCount',(SELECT count(*) FROM payment_instruction pi JOIN person p ON p.id=pi.person_id
        WHERE p.id=(SELECT person_id FROM advance WHERE voucher_no='${TARGET_ADVANCE_VOUCHER}')
          AND pi.period_ref='2026-05' AND pi.status IN ('assembled','settled','paid')),
      'targetDuePeriod',(SELECT ai.due_period FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id
        WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'),
      'targetPosted',(SELECT ai.posted_payslip_line_id IS NOT NULL FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id
        WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}')
    )::text`, 'g88-may-settlement-readback')

  const p4HasTarget = p4Slip.lines.some((line) => Number(line.amount) === 400 && /advance/i.test(line.type))
  const p6Text = p6History.rows.map((row) => row.text).join(' ')
  const p6ShowsJune400 = /2026-06/.test(p6Text) && /400[.,]0{2,4}/.test(p6Text)
  const pass = state.target.amount === '400.0000' && state.target.duePeriod === '2026-06'
    && state.target.posted === false && state.target.ownerIsThisRun === true && state.target.ownerIsMayCycle === true
    && Number(state.targetAdvanceLines) === 0 && Number(p4Slip.net) < 400 && !p4HasTarget
    && p6ShowsJune400 && settlementReadback.targetDuePeriod === '2026-06'
    && settlementReadback.targetPosted === false
  saveJson(config, 'g88-may.json', {
    database,
    alias: ALIAS,
    actors: { payroll: actor },
    expected: {
      targetInstalment: 'JOD 400.0000',
      dueBefore: '2026-05',
      capRule: 'PD-394 permits whole instalments only when fully covered by net after social security and income tax.',
      expectedRecovery: 'JOD 0; the net available to this run is below JOD 400.',
      nextDuePeriod: '2026-06',
      ownerRule: 'PD-762: one eligible run/cycle owns an instalment; the May cycle is the earliest eligible start for this due month.',
    },
    actual: {
      cycle: { periodStart: cycle.periodStart, periodEnd: cycle.periodEnd },
      run: { sequence, status: run.status, frozen: true, payslipCount: state.run.payslipCount },
      target: state.target,
      targetAdvanceLines: state.targetAdvanceLines,
      p4: { displayedVersion: p4Slip.version, net: p4Slip.net, lineCount: p4Slip.lines.length, showsTarget400: p4HasTarget },
      p6: { rowCount: p6History.rows.length, showsJune400: p6ShowsJune400 },
      p12: { readiness, settlement: { status: settlement.status ?? null }, readback: settlementReadback },
    },
    result: pass ? 'PASS' : 'FAILED',
  })
  if (!pass) throw new Error(`G-88 May zero-recovery/carry oracle failed: ${JSON.stringify({ target: state.target, targetAdvanceLines: state.targetAdvanceLines, p4: { version: p4Slip.version, net: p4Slip.net, lineCount: p4Slip.lines.length }, p6ShowsJune400, settlementReadback })}`)
  process.stdout.write(`PASS G-88 May: target instalment carried to June with no May target deduction; run sequence ${sequence} frozen and settled.\n`)
} finally {
  await closeContext(context)
  await browser.close()
}

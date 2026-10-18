import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { p4, p6 } from '../../../../../../tools/e2e/actions/index.js'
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
  throw new Error('G-88 May review requires the guarded GDP-QAC clone and its assigned ports.')
}

const target = await loadPrivateTarget(config)
const sensitive = await loadSensitiveIdentifiers(config, target)
const advanceRows = await privateRead<{ id: string }>(config, `
  SELECT id FROM advance WHERE voucher_no=$1`, [TARGET_ADVANCE_VOUCHER])
if (advanceRows.length !== 1) throw new Error('The May carry review could not resolve its single target advance.')
const runRows = await privateRead<{ id: string; sequence: number; status: string; frozen: boolean }>(config, `
  SELECT pr.id,pr.sequence,pr.status,pr.frozen
  FROM payroll_run pr
  JOIN accounting_period ap ON ap.id=pr.accounting_period_id
  WHERE ap.year_month='2026-05' AND pr.version_kind='payment' AND pr.pay_cycle_id IS NULL
    AND EXISTS (
      SELECT 1 FROM payslip s JOIN advance a ON a.person_id=s.person_id
      WHERE s.payroll_run_id=pr.id AND a.voucher_no=$1
    )
  ORDER BY pr.started_at DESC LIMIT 1`, [TARGET_ADVANCE_VOUCHER])
if (runRows.length !== 1 || runRows[0]!.status !== 'frozen' || !runRows[0]!.frozen) {
  throw new Error('The May monthly payment version containing S002 must remain frozen for review.')
}
const run = runRows[0]!
const sensitiveWithRun = [...sensitive, run.id]

const browser = await launchBrowser(config)
try {
  const context = await createContext(browser, { config, userId: actor })
  try {
    const page = await loginAs(context, actor, config)
    const slip = await evidenceStep({
      page, config, actor, screen: 'P-4', action: 'Review S002’s frozen May payment payslip',
      expected: 'The selected version is the frozen May monthly run; it has no JOD 400 target recovery line.',
      evidenceKey: 'g88-may-monthly-p4-final-review', identifiers: sensitiveWithRun, fullTrace: false,
      fn: () => p4.readPayslip(page, { person: target.employeeNumber, month: '2026-05', version: run.id }, { config, evidence: 'none' }),
    }) as { version: string; versionOptions: Array<{ value: string; label: string }>; net: string; lines: Array<{ type: string; amount: string }> }
    const p6History = await evidenceStep({
      page, config, actor, screen: 'P-6', action: 'Review S002’s carried June instalment',
      expected: 'P-6 shows the JOD 400 target instalment outstanding in June after the May carry.',
      evidenceKey: 'g88-may-monthly-p6-final-review', identifiers: sensitiveWithRun, fullTrace: false,
      fn: () => p6.readInstallments(page, { id: advanceRows[0]!.id, keepOpen: true }, { config, evidence: 'none' }),
    }) as { rows: Array<{ key: string; text: string }> }

    const state = readback(config, `WITH target AS (
        SELECT a.id AS advance_id,ai.sequence AS installment_sequence,ai.amount,ai.due_period,
          ai.posted_payslip_line_id,ai.allocation_payroll_run_id,ai.allocation_period_ref,
          ai.allocation_pay_cycle_id,p.id AS person_id
        FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id
        WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'
      ), selected AS (SELECT * FROM payroll_run WHERE id='${run.id}')
      SELECT json_build_object(
        'database',current_database(),'alias','${ALIAS}',
        'run',(SELECT json_build_object('sequence',sequence,'status',status,'frozen',frozen,
          'payslipCount',(SELECT count(*) FROM payslip WHERE payroll_run_id=selected.id)) FROM selected),
        'target',(SELECT json_build_object('amount',amount::text,'duePeriod',due_period,
          'posted',posted_payslip_line_id IS NOT NULL,'ownerIsThisRun',allocation_payroll_run_id='${run.id}',
          'ownerPeriod',allocation_period_ref,'ownerCycleIsNull',allocation_pay_cycle_id IS NULL) FROM target),
        'targetRecoveryLines',(SELECT count(*) FROM target t JOIN advance_instalment_allocation_event e
          ON e.advance_id=t.advance_id AND e.sequence=t.installment_sequence AND e.payroll_run_id='${run.id}'
          JOIN payslip_line pl ON pl.id=e.payslip_line_id AND pl.line_type='advance_repayment'),
        'events',(SELECT coalesce(json_agg(json_build_object('type',e.event_type,'period',e.period_ref,
          'targetPeriod',e.target_period_ref,'amount',e.amount::text) ORDER BY e.occurred_at),'[]'::json)
          FROM target t JOIN advance_instalment_allocation_event e
            ON e.advance_id=t.advance_id AND e.sequence=t.installment_sequence),
        's002Slips',(SELECT coalesce(json_agg(json_build_object('gross',s.gross::text,'net',s.net::text,
          'advanceLineCount',(SELECT count(*) FROM payslip_line pl WHERE pl.payslip_id=s.id AND pl.line_type='advance_repayment'))),'[]'::json)
          FROM payslip s JOIN selected r ON r.id=s.payroll_run_id JOIN target t ON t.person_id=s.person_id),
        'maySettlements',(SELECT count(*) FROM settlement st JOIN target t ON t.person_id=st.person_id WHERE st.period_ref='2026-05'),
        'mayInstructions',(SELECT count(*) FROM settlement st JOIN payment_instruction pi ON pi.settlement_id=st.id
          JOIN target t ON t.person_id=st.person_id WHERE st.period_ref='2026-05')
      )::text`, 'g88-may-final-review-readback')
    const settlementState = readback(config, `SELECT json_build_object(
        'database',current_database(),'alias','${ALIAS}',
        'maySettlements',(SELECT count(*) FROM settlement st JOIN person p ON p.id=st.person_id
          JOIN advance a ON a.person_id=p.id WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}' AND st.period_ref='2026-05'),
        'mayInstructions',(SELECT count(*) FROM settlement st JOIN payment_instruction pi ON pi.settlement_id=st.id
          JOIN person p ON p.id=st.person_id JOIN advance a ON a.person_id=p.id
          WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}' AND st.period_ref='2026-05'),
        'targetDuePeriod',(SELECT ai.due_period FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id
          WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}'),
        'targetPosted',(SELECT ai.posted_payslip_line_id IS NOT NULL FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id
          WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}')
      )::text`, 'g88-may-final-settlement-readback')

    const totalNet = (state.s002Slips as Array<{ net: string }>).reduce((sum, item) => sum + Number(item.net), 0)
    const p6Text = p6History.rows.map((row) => row.text).join(' ')
    const p6ShowsJune400 = /2026-06/.test(p6Text) && /400[.,]0{2,4}/.test(p6Text)
    const p4SelectedRun = slip.version === run.id && slip.versionOptions.some((option) => option.value === run.id)
    const p4ShowsTarget400 = slip.lines.some((line) => /advance|سلفة|قسط/.test(line.type) && Number(line.amount.replaceAll(',', '')) === 400)
    const carried = (state.events as Array<{ type: string; period: string; targetPeriod: string | null; amount: string }>).some((event) =>
      event.type === 'carried_forward' && event.period === '2026-05' && event.targetPeriod === '2026-06' && event.amount === '400.0000')
    const released = (state.events as Array<{ type: string; period: string; targetPeriod: string | null; amount: string }>).some((event) =>
      event.type === 'released' && event.period === '2026-05' && event.amount === '400.0000')
    const pass = state.run.frozen === true && state.target.amount === '400.0000'
      && state.target.duePeriod === '2026-06' && state.target.posted === false
      && state.target.ownerIsThisRun === null && state.target.ownerCycleIsNull === true
      && Number(state.targetRecoveryLines) === 0 && carried && released && totalNet < 400
      && p4SelectedRun && !p4ShowsTarget400 && p6ShowsJune400
      && settlementState.maySettlements > 0 && settlementState.mayInstructions > 0
      && settlementState.targetDuePeriod === '2026-06' && settlementState.targetPosted === false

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
        monthlyRun: state.run,
        target: state.target,
        targetRecoveryLines: state.targetRecoveryLines,
        events: state.events,
        slips: state.s002Slips,
        totalNet,
        p4: {
          selectedRunVersion: p4SelectedRun,
          status: slip.status,
          displayedNet: slip.net,
          advanceLines: slip.lines.filter((line) => /advance|سلفة|قسط/.test(line.type)).map((line) => ({ type: line.type, amount: line.amount })),
          showsTarget400: p4ShowsTarget400,
        },
        p6: { rowCount: p6History.rows.length, showsJune400: p6ShowsJune400 },
        p12: { action: 'completed', readback: settlementState },
      },
      result: pass ? 'PASS' : 'FAILED',
    })
    if (!pass) throw new Error('The final read-only May checkpoint did not prove the zero-recovery carry and frozen settlement state.')
    process.stdout.write(`PASS G-88 May review: run sequence ${run.sequence} is frozen; JOD 400 is carried to June, not recovered in May.\n`)
  } finally {
    await closeContext(context)
  }
} finally {
  await browser.close()
}

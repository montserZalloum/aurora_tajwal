import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { p2, p12 } from '../../../../../../tools/e2e/actions/index.js'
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
const database = config.expectedDb
const actor = 'QA-GDPC-G88-PAYROLL'
if (config.apiPort !== 3763 || config.appPort !== 4963) {
  throw new Error('G-88 June settlement requires the assigned GDP-QAC ports.')
}
const target = await loadPrivateTarget(config)
let sensitive = await loadSensitiveIdentifiers(config, target)
const runRows = await privateRead<{ id: string; sequence: number; status: string; frozen: boolean }>(config, `
  SELECT DISTINCT pr.id,pr.sequence,pr.status,pr.frozen
  FROM advance a JOIN payslip s ON s.person_id=a.person_id
  JOIN payroll_run pr ON pr.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=pr.accounting_period_id
  WHERE a.voucher_no=$1 AND ap.year_month='2026-06' AND pr.version_kind='payment' AND pr.pay_cycle_id IS NULL
  ORDER BY pr.sequence`, [TARGET_ADVANCE_VOUCHER])
if (runRows.length !== 2 || runRows[1]!.sequence !== 2 || runRows[1]!.status !== 'completed') {
  throw new Error('June P-12 setup expected a completed June sequence-2 payment version after the rerun.')
}
const latestRun = runRows[1]!
sensitive = [...sensitive, ...runRows.map((run) => run.id)]

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
let stage = 'freeze'
try {
  const page = await loginAs(context, actor, config)
  let freeze: { status: string; reason?: string; response?: unknown } = { status: latestRun.frozen ? 'already_frozen' : 'pending' }
  if (!latestRun.frozen) {
    freeze = await evidenceStep({
      page, config, actor, screen: 'P-2', action: 'Freeze the latest June payment version',
      expected: 'The latest June payment version, sequence 2, is frozen for P-12 settlement.',
      evidenceKey: 'g88-june-freeze', identifiers: sensitive, fullTrace: true,
      fn: () => p2.freezeRun(page, {
        runId: latestRun.id, sequence: 2, month: '2026-06', scope: target.department,
        reason: 'اعتماد نسخة يونيو بعد التحقق من استرداد القسط المرحّل',
      }, { config, evidence: 'none' }),
    }) as { status: string; reason?: string; response?: unknown }
  }

  stage = 'p12-readiness'
  const readiness = await evidenceStep({
    page, config, actor, screen: 'P-12', action: 'Read June settlement readiness',
    expected: 'P-12 is ready to assemble the latest frozen June payslip for S002.',
    evidenceKey: 'g88-june-p12-readiness', identifiers: sensitive, fullTrace: false,
    fn: () => p12.readRunReadiness(page, { person: target.employeeNumber, month: '2026-06' }, { config, evidence: 'none' }),
  }) as { readinessVisible: boolean; assembleEnabled: boolean; settleEnabled: boolean; outdatedFrozen: boolean }
  if (!readiness.readinessVisible || readiness.outdatedFrozen) {
    throw new Error('P-12 did not show an actionable current frozen June run.')
  }

  stage = 'p12-settle'
  const previous = await privateRead<{ count: number }>(config, `
    SELECT count(*)::int AS count FROM settlement s
    JOIN advance a ON a.person_id=s.person_id
    WHERE a.voucher_no=$1 AND s.period_ref='2026-06' AND s.status='settled'`, [TARGET_ADVANCE_VOUCHER])
  let settlement: {
    assembly: { httpStatus: number; settlementStatus: string; net: string | null; payslipRows: number }
    settlement: { httpStatus: number; settlementStatus: string; paymentInstructionCreated: boolean }
  } | null = null
  if (Number(previous[0]?.count ?? 0) === 0) {
    settlement = await evidenceStep({
      page, config, actor, screen: 'P-12', action: 'Settle the June payroll version for S002',
      expected: 'P-12 settles the one June sequence-2 payslip with its single current JOD 400 advance deduction.',
      evidenceKey: 'g88-june-p12-settlement', identifiers: sensitive, fullTrace: true,
      fn: () => p12.settlePerson(page, { person: target.employeeNumber, month: '2026-06' }, { config, evidence: 'none' }),
    }) as typeof settlement
  }

  const state = readback(config, `WITH target AS (
      SELECT a.id AS advance_id,ai.sequence AS installment_sequence,ai.amount,ai.due_period,
        ai.posted_payslip_line_id,ai.allocation_payroll_run_id,ai.allocation_period_ref,
        ai.allocation_pay_cycle_id,p.id AS person_id
      FROM advance a JOIN advance_installment ai ON ai.advance_id=a.id JOIN person p ON p.id=a.person_id
      WHERE a.voucher_no='${TARGET_ADVANCE_VOUCHER}' AND ai.cancelled_at IS NULL
    ), latest AS (
      SELECT pr.* FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id
      JOIN payslip s ON s.payroll_run_id=pr.id JOIN target t ON t.person_id=s.person_id
      WHERE ap.year_month='2026-06' AND pr.version_kind='payment' AND pr.pay_cycle_id IS NULL
      ORDER BY pr.sequence DESC LIMIT 1
    ), expected_slips AS (
      SELECT s.id FROM payslip s JOIN target t ON t.person_id=s.person_id JOIN latest r ON r.id=s.payroll_run_id
    ), live_settlements AS (
      SELECT s.* FROM settlement s JOIN target t ON t.person_id=s.person_id
      WHERE s.period_ref='2026-06' AND s.status<>'superseded'
    )
    SELECT json_build_object(
      'database',current_database(),'alias','${ALIAS}',
      'latestRun',(SELECT json_build_object('sequence',sequence,'status',status,'frozen',frozen,
        'payslipCount',(SELECT count(*) FROM expected_slips)) FROM latest),
      'target',(SELECT json_build_object('amount',amount::text,'duePeriod',due_period,
        'posted',posted_payslip_line_id IS NOT NULL,
        'ownerSequence',(SELECT sequence FROM payroll_run WHERE id=allocation_payroll_run_id),
        'ownerPeriod',allocation_period_ref,'ownerCycleIsNull',allocation_pay_cycle_id IS NULL,
        'ownerLineCount',(SELECT count(*) FROM payslip_line pl JOIN payslip s ON s.id=pl.payslip_id
          WHERE pl.id=posted_payslip_line_id AND pl.line_type='advance_repayment' AND s.payroll_run_id=allocation_payroll_run_id),
        'ownerLineAmount',(SELECT pl.amount::text FROM payslip_line pl WHERE pl.id=posted_payslip_line_id)
      ) FROM target),
      'settlement',(SELECT json_build_object('rows',(SELECT count(*) FROM live_settlements),
        'settledRows',(SELECT count(*) FROM live_settlements WHERE status='settled'),
        'status',(SELECT status FROM live_settlements ORDER BY settled_at DESC NULLS LAST LIMIT 1),
        'net',(SELECT net::text FROM live_settlements ORDER BY settled_at DESC NULLS LAST LIMIT 1),
        'slipCount',(SELECT cardinality(payslip_ids) FROM live_settlements ORDER BY settled_at DESC NULLS LAST LIMIT 1),
        'slipSetMatches',COALESCE((SELECT cardinality(s.payslip_ids)=(SELECT count(*) FROM expected_slips)
          AND NOT EXISTS (SELECT id FROM expected_slips EXCEPT SELECT unnest(s.payslip_ids))
          AND NOT EXISTS (SELECT unnest(s.payslip_ids) EXCEPT SELECT id FROM expected_slips)
          FROM live_settlements s WHERE s.status='settled' ORDER BY s.settled_at DESC NULLS LAST LIMIT 1),false),
        'instructions',(SELECT count(*) FROM payment_instruction pi JOIN live_settlements s ON s.id=pi.settlement_id),
        'uniqueInstructionSettlements',(SELECT count(DISTINCT pi.settlement_id) FROM payment_instruction pi JOIN live_settlements s ON s.id=pi.settlement_id)
      )),
      'currentOwnerLineCount',(SELECT count(*) FROM target t JOIN advance_instalment_allocation_event e
        ON e.advance_id=t.advance_id AND e.sequence=t.installment_sequence
        JOIN latest r ON r.id=e.payroll_run_id
        JOIN payslip_line pl ON pl.id=e.payslip_line_id AND pl.line_type='advance_repayment'
        WHERE pl.amount=400),
      'currentOwnerLineAmount',(SELECT coalesce(sum(pl.amount),0)::text FROM target t
        JOIN advance_instalment_allocation_event e ON e.advance_id=t.advance_id AND e.sequence=t.installment_sequence
        JOIN latest r ON r.id=e.payroll_run_id
        JOIN payslip_line pl ON pl.id=e.payslip_line_id AND pl.line_type='advance_repayment')
    )::text`, 'g88-june-p12-settlement-readback')
  const pass = freeze.status === 'frozen' || freeze.status === 'already_frozen'
    ? state.latestRun.sequence === 2 && state.latestRun.status === 'frozen' && state.latestRun.frozen === true
      && state.target.posted === true && state.target.ownerSequence === 2 && state.target.ownerPeriod === '2026-06'
      && state.target.ownerCycleIsNull === true && Number(state.target.ownerLineCount) === 1
      && state.target.ownerLineAmount === '400.0000' && Number(state.currentOwnerLineCount) === 1
      && state.currentOwnerLineAmount === '400.0000' && Number(state.settlement.rows) === 1
      && Number(state.settlement.settledRows) === 1 && state.settlement.status === 'settled'
      && state.settlement.slipSetMatches === true && Number(state.settlement.slipCount) === 1
      && Number(state.settlement.instructions) === 1 && Number(state.settlement.uniqueInstructionSettlements) === 1
    : false
  saveJson(config, 'g88-june-settlement.json', {
    database, alias: ALIAS,
    p2: { freezeStatus: freeze.status, latestSequence: 2 },
    p12: {
      readiness: { visible: readiness.readinessVisible, assemblyEnabled: readiness.assembleEnabled, settleEnabled: readiness.settleEnabled, outdatedFrozen: readiness.outdatedFrozen },
      settlement: settlement ? {
        assemblyHttpStatus: settlement.assembly.httpStatus,
        assemblyStatus: settlement.assembly.settlementStatus,
        net: settlement.assembly.net,
        payslipRows: settlement.assembly.payslipRows,
        settleHttpStatus: settlement.settlement.httpStatus,
        settlementStatus: settlement.settlement.settlementStatus,
        paymentInstructionCreated: settlement.settlement.paymentInstructionCreated,
      } : { alreadySettledBeforeReadback: true },
    },
    readback: state,
    result: pass ? 'PASS' : 'FAILED',
    classification: pass ? 'PASS' : 'uncertain',
    priorHarnessFailure: {
      result: 'FAILED', classification: 'harness',
      reason: 'The first P-2 freeze selector used sequence 2 alone; P-2 lists audit and payment sequence numbers together. The shared action already accepts the exact run id, so the retry uses that business key.',
    },
  })
  if (!pass) throw new Error('P-2 freeze or P-12 settlement readback did not match the latest June owner and slip set.')
  process.stdout.write('PASS G-88 June lifecycle: sequence 2 frozen and settled once through P-12 with the JOD 400 owner line.\n')
} catch (error) {
  const status = typeof error === 'object' && error !== null && 'status' in error ? Number((error as { status: unknown }).status) : null
  saveJson(config, 'g88-june-settlement.json', {
    database, alias: ALIAS, stage,
    result: 'BLOCKED', classification: status === 429 ? 'environment/setup'
      : status !== null && status >= 400 ? 'product'
        : error instanceof Error && 'kind' in error ? 'harness' : 'uncertain',
    errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
  })
  throw error
} finally {
  await closeContext(context)
  await browser.close()
}

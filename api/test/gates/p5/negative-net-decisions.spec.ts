import { describe, expect, it } from 'vitest'
import { createAccountingPeriodService, createPayrollOverrideService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import { createAdvanceService } from '../../../src/money/payroll/advances.factories.js'
import { createPayrollSlipReadService } from '../../../src/money/payroll/run/reads.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { loadPayrollReasonCodes } from '../../../db/seed/p5/reason-codes.js'
import {
  P5_PERIOD_MAY,
  approveAttendanceDaysFixture,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

const CTX: WriteContext = {
  actorId: 'p5-negative-net-decision-proposer',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-negative-net-decision',
}

const DECISIONS = [
  { decision: 'carry forward', reasonCode: 'RC-P08', code: 'carry_forward', slipStatus: 'computed', lineType: 'negative_net_carry' },
  { decision: 'employer absorbs', reasonCode: 'RC-P09', code: 'employer_absorbs', slipStatus: 'computed', lineType: 'employer_absorbed' },
  { decision: 'documented suspension', reasonCode: 'RC-P10', code: 'documented_suspension', slipStatus: 'suspended', lineType: null },
] as const

async function seedExactNegativeMonth() {
  await seedPayrollRuleLayer()
  await loadPayrollReasonCodes()
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    hoursPerDay: 8,
    ssRegisteredWage: '2025.7026',
    ssEnrolled: true,
    workedDays: [4, 5, 6, 7],
  })
  const period = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
  const run = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
  const { rows } = await ownerPool().query<{ net: string }>(
    `SELECT SUM(net)::text AS net FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
    [run.run_id, month.person.id],
  )
  expect(rows[0]?.net, 'G4 typed zeros produce the corpus net −59.62').toBe('-59.6200')
  return { month, period, sourceNet: rows[0]!.net }
}

async function appliedDecision(personId: string, periodRef: string, amount: string, decision: 'carry_forward' | 'employer_absorbs' | 'documented_suspension') {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM reason_code WHERE system_key = $1 AND domain = 'payroll'`,
    [`payroll.negative_net.${decision}`],
  )
  const reason = rows[0]
  if (!reason) throw new Error(`missing seeded reason for ${decision}`)
  const overrides = createPayrollOverrideService()
  const proposal = await overrides.propose({
    subject: { person_id: personId, period_ref: periodRef },
    applied_value: amount,
    reason_code_id: reason.id,
    decision,
    note: 'قرار مسبب للصافي السالب',
  }, CTX)
  await overrides.approve(proposal.id, { ...CTX, actorId: 'p5-negative-net-independent-approver' })
  await overrides.apply(proposal.id, CTX)
  return proposal.id
}

async function changeRegisteredWage(personId: string, delta: string): Promise<void> {
  await ownerPool().query(
    `UPDATE person SET ss_registered_wage = ss_registered_wage + $2::numeric WHERE id = $1`,
    [personId, delta],
  )
}

async function voidAppliedDecision(overrideId: string): Promise<void> {
  const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM reason_code WHERE name_ar = 'تجاوز يدوي لسطر قسيمة' AND domain = 'payroll'`,
  )
  const reason = rows[0]
  if (!reason) throw new Error('missing seeded payroll void reason RC-P11')
  await createPayrollOverrideService().void(overrideId, {
    ...CTX,
    reasonCodeId: reason.id,
    reason: 'إلغاء قرار لم يعد مناسباً',
  } as WriteContext)
}

function readContext(legalEntityId: string, asOf: string): ScopeContext {
  return {
    principal: {
      userAccountId: CTX.actorId,
      realm: 'staff',
      roles: ['payroll_accountant'],
      permissions: ['payroll.run.read', 'payroll.payslip.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf,
  }
}

describe('p5 gate · BR-9e negative-net decisions', () => {
  it('refuses a reserved reason whose decision key contradicts the chosen decision', async () => {
    const { month } = await seedExactNegativeMonth()
    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM reason_code WHERE legal_entity_id = $1 AND system_key = 'payroll.negative_net.carry_forward'`,
      [month.org.legalEntityId],
    )
    expect(rows).toHaveLength(1)
    await expect(createPayrollOverrideService().propose({
      subject: { person_id: month.person.id, period_ref: P5_PERIOD_MAY },
      applied_value: '59.6200',
      reason_code_id: rows[0]!.id,
      decision: 'employer_absorbs',
      note: 'اختبار تطابق السبب والقرار',
    }, CTX)).rejects.toMatchObject({
      code: 'ValidationFailed',
      status: 422,
      messageAr: 'اختر سبباً يوافق قرار الصافي السالب',
    })
  })

  it.each(DECISIONS)('$decision is an approved override that clears INV-12 on the next run', async ({ reasonCode: _reasonCode, code, slipStatus, lineType }) => {
    await seedPayrollRuleLayer()
    await loadPayrollReasonCodes()
    const month = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      workedDays: [4, 5, 6, 7],
      ssRegisteredWage: '3000.0000',
      ssEnrolled: true,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: month.department.id,
      yearMonth: P5_PERIOD_MAY,
    })
    const runs = createPayrollRunService()
    const first = await runs.start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const { rows: totalRows } = await ownerPool().query<{ net: string }>(
      `SELECT SUM(net)::text AS net FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [first.run_id, month.person.id],
    )
    const sourceNet = totalRows[0]?.net ?? '0.0000'
    expect(Number(sourceNet), 'the source run must reach INV-12 with a negative summed net').toBeLessThan(0)

    const { rows: reasonRows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM reason_code WHERE system_key = $1 AND domain = 'payroll'`,
      [`payroll.negative_net.${code}`],
    )
    expect(reasonRows, `${_reasonCode} is seeded as a required payroll reason`).toHaveLength(1)
    const overrides = createPayrollOverrideService()
    const proposal = await overrides.propose(
      {
        subject: { person_id: month.person.id, period_ref: P5_PERIOD_MAY },
        applied_value: sourceNet.slice(1),
        reason_code_id: reasonRows[0]!.id,
        decision: code,
        note: 'قرار مسبب لحسم صافي الشهر',
      },
      CTX,
    )
    await expect(overrides.approve(proposal.id, CTX), 'same-actor approval remains refused').rejects.toMatchObject({ code: 'SameActor' })
    await overrides.approve(proposal.id, { ...CTX, actorId: 'p5-negative-net-decision-approver' })
    await overrides.apply(proposal.id, CTX)
    const { rows: storedDecisionRows } = await ownerPool().query<{ decision: string | null }>(
      `SELECT subject_ref->>'negative_net_decision' AS decision FROM "override" WHERE id = $1`,
      [proposal.id],
    )
    expect(storedDecisionRows[0]?.decision).toBe(code)

    const { rows: queueRows } = await ownerPool().query<{
      status: string
      resolution_kind: string | null
      override_id: string | null
    }>(
      `SELECT status, resolution_kind, resolution_ref->>'payroll_override_id' AS override_id
         FROM review_queue_item
        WHERE kind = 'negative_net' AND person_id = $1 AND period = $2`,
      [month.person.id, P5_PERIOD_MAY],
    )
    expect(queueRows[0], 'apply resolves the original item with the applied decision reference').toMatchObject({
      status: 'resolved',
      resolution_kind: 'override_applied',
      override_id: proposal.id,
    })

    const { rows: ledgerRows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM exception_ledger_entry WHERE override_id = $1 AND kind = 'applied'`,
      [proposal.id],
    )
    expect(ledgerRows[0]?.count, 'run replay does not make another PD-8 ledger entry').toBe('1')

    const rerun = await runs.start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const { rows: finalRows } = await ownerPool().query<{
      run_status: string
      slip_status: string
      net: string
    }>(
      `SELECT r.status AS run_status, p.status AS slip_status, SUM(p.net)::text AS net
         FROM payroll_run r JOIN payslip p ON p.payroll_run_id = r.id
        WHERE r.id = $1 AND p.person_id = $2
        GROUP BY r.status, p.status`,
      [rerun.run_id, month.person.id],
    )
    expect(finalRows[0], 'an applied BR-9e decision is consumed by the re-run').toMatchObject({
      run_status: 'completed',
      slip_status: slipStatus,
      net: '0.0000',
    })
    expect(Number(finalRows[0]?.net), 'INV-12 never leaves a negative payable net').toBeGreaterThanOrEqual(0)
    const { rows: decisionLines } = await ownerPool().query<{ line_type: string; is_override: boolean; override_id: string | null }>(
      `SELECT l.line_type, l.is_override, l.override_id
         FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.override_id = $3`,
      [rerun.run_id, month.person.id, proposal.id],
    )
    if (lineType === null) {
      expect(decisionLines, 'documented suspension does not invent a money line').toHaveLength(0)
    } else {
      expect(decisionLines).toEqual([{ line_type: lineType, is_override: true, override_id: proposal.id }])
    }
    expect(code).toBeTruthy()
    if (code === 'documented_suspension') {
      const { rows: suspendedRows } = await ownerPool().query<{ count: string; amount: string }>(
        `SELECT count(*)::text AS count, SUM(amount)::text AS amount
           FROM payroll_negative_net_suspension WHERE person_id = $1 AND period_ref = $2 AND status = 'open'`,
        [month.person.id, P5_PERIOD_MAY],
      )
      expect(suspendedRows[0]?.count).toBe('1')
      expect(suspendedRows[0]?.amount).toBe(sourceNet.slice(1))
    }

    const { rows: ledgerAfterRerun } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM exception_ledger_entry WHERE override_id = $1 AND kind = 'applied'`,
      [proposal.id],
    )
    expect(ledgerAfterRerun[0]?.count, 'a re-run never duplicates the apply-trigger ledger entry').toBe('1')
    // PD-624: the month's days are approved before the close (the fixture seeds them captured).
    await approveAttendanceDaysFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const closeCtx = { ...CTX, legalEntityId: month.org.legalEntityId }
    // PD-689–691: preserve the explicit freeze-before-close workflow after proving that the
    // approved override made the latest payment version's payable net non-negative.
    await expect(
      runs.freeze(rerun.run_id, { reason: 'اعتماد النسخة النهائية قبل الإقفال' }, closeCtx),
      'the latest completed payment run is frozen before proposing close',
    ).resolves.toMatchObject({ status: 'frozen' })
    await expect(
      createAccountingPeriodService().proposeClose(
        period.id,
        { reason_code_id: null, note: null },
        closeCtx,
      ),
      'the completed decision no longer blocks the month close',
    ).resolves.toMatchObject({ status: 'proposed' })
  })

  it('carries exactly −59.6200 into June once even when both months are re-run', async () => {
    const { month, period, sourceNet } = await seedExactNegativeMonth()
    const overrideId = await appliedDecision(month.person.id, P5_PERIOD_MAY, sourceNet.slice(1), 'carry_forward')
    const runs = createPayrollRunService()
    await runs.start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const mayRerun = await runs.start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)

    const juneMonth = await seedPayrollMonthFixture({
      period: '2026-06',
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      ssRegisteredWage: '2025.7026',
      ssEnrolled: true,
      contractId: month.contract.id,
      personId: month.person.id,
    })
    const junePeriod = await seedAccountingPeriodFixture({ departmentId: juneMonth.department.id, yearMonth: '2026-06' })
    const juneFirst = await runs.start({ accounting_period_id: junePeriod.id, version_kind: 'payment' }, CTX)
    const juneSecond = await runs.start({ accounting_period_id: junePeriod.id, version_kind: 'payment' }, CTX)

    const { rows: obligations } = await ownerPool().query<{ count: string; amount: string; to_period: string }>(
      `SELECT count(*)::text AS count, SUM(amount)::text AS amount, MIN(to_period)::text AS to_period
         FROM payroll_carried_negative_net WHERE override_id = $1`,
      [overrideId],
    )
    expect(obligations[0]).toMatchObject({ count: '1', amount: '59.6200', to_period: '2026-06' })

    for (const [runId, expectedAmount] of [
      [mayRerun.run_id, '59.6200'],
      [juneFirst.run_id, '-59.6200'],
      [juneSecond.run_id, '-59.6200'],
    ] as const) {
      const { rows } = await ownerPool().query<{ n: string; amount: string }>(
        `SELECT count(*)::text AS n, COALESCE(SUM(l.amount), 0)::text AS amount
           FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
          WHERE p.payroll_run_id = $1 AND p.person_id = $2
            AND l.line_type = CASE WHEN p.period_ref = '2026-05' THEN 'negative_net_carry' ELSE 'carried_negative_net' END
            AND l.override_id = $3`,
        [runId, month.person.id, overrideId],
      )
      expect(rows[0]?.n, `run ${runId} contains one decision/carry line`).toBe('1')
      expect(rows[0]?.amount).toBe(expectedAmount)
    }
    const { rows: juneAmounts } = await ownerPool().query<{ amount: string }>(
      `SELECT SUM(l.amount)::text AS amount
         FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type = 'carried_negative_net'`,
      [juneFirst.run_id, month.person.id],
    )
    expect(juneAmounts[0]?.amount, 'the next month receives the deduction once, not a duplicate').toBe('-59.6200')
    const { rows: ledgerRows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM exception_ledger_entry WHERE override_id = $1 AND kind = 'applied'`,
      [overrideId],
    )
    expect(ledgerRows[0]?.count, 'four month re-runs still leave one apply-trigger ledger entry').toBe('1')
  })

  it('refuses a carry decision when the immediately following month is already closed', async () => {
    const { month, sourceNet } = await seedExactNegativeMonth()
    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-06', status: 'closed' })
    const { rows: reasonRows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM reason_code WHERE system_key = 'payroll.negative_net.carry_forward' AND domain = 'payroll'`,
    )
    const overrides = createPayrollOverrideService()
    const proposal = await overrides.propose({
      subject: { person_id: month.person.id, period_ref: P5_PERIOD_MAY },
      applied_value: sourceNet.slice(1),
      reason_code_id: reasonRows[0]!.id,
      decision: 'carry_forward',
      note: 'ترحيل مسبب للصافي السالب',
    }, CTX)
    await overrides.approve(proposal.id, { ...CTX, actorId: 'p5-negative-net-independent-approver' })

    await expect(overrides.apply(proposal.id, CTX)).rejects.toMatchObject({ code: 'PeriodClosed' })
    const { rows: decisions } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payroll_negative_net_decision WHERE override_id = $1`,
      [proposal.id],
    )
    expect(decisions[0]?.n, 'refusal does not create a carry obligation').toBe('0')
  })

  it('records employer absorption as a company cost and creates no next-month deduction', async () => {
    const { month, period, sourceNet } = await seedExactNegativeMonth()
    await appliedDecision(month.person.id, P5_PERIOD_MAY, sourceNet.slice(1), 'employer_absorbs')
    const runs = createPayrollRunService()
    const may = await runs.start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const { rows: costLines } = await ownerPool().query<{ line_type: string; amount: string; is_override: boolean }>(
      `SELECT l.line_type, l.amount::text AS amount, l.is_override
         FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type = 'employer_absorbed'`,
      [may.run_id, month.person.id],
    )
    expect(costLines).toEqual([{ line_type: 'employer_absorbed', amount: '59.6200', is_override: true }])
    const { rows: companyCost } = await ownerPool().query<{ amount: string }>(
      `SELECT SUM(amount)::text AS amount FROM payroll_negative_net_decision
        WHERE person_id = $1 AND period_ref = $2 AND decision = 'employer_absorbs'`,
      [month.person.id, P5_PERIOD_MAY],
    )
    expect(companyCost[0]?.amount, 'the employer absorption is reportable as company cost').toBe('59.6200')
    const { rows: obligations } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payroll_carried_negative_net WHERE person_id = $1`,
      [month.person.id],
    )
    expect(obligations[0]?.n).toBe('0')

    const june = await seedPayrollMonthFixture({
      period: '2026-06', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      hoursPerDay: 8, ssRegisteredWage: '2025.7026', ssEnrolled: true,
      contractId: month.contract.id, personId: month.person.id,
    })
    const junePeriod = await seedAccountingPeriodFixture({ departmentId: june.department.id, yearMonth: '2026-06' })
    const juneRun = await runs.start({ accounting_period_id: junePeriod.id, version_kind: 'payment' }, CTX)
    const { rows: carried } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type = 'carried_negative_net'`,
      [juneRun.run_id, month.person.id],
    )
    expect(carried[0]?.n).toBe('0')
  })

  it('suspends without a money line, stays visible, closes, then carries to the next open month', async () => {
    const { month, period, sourceNet } = await seedExactNegativeMonth()
    await appliedDecision(month.person.id, P5_PERIOD_MAY, sourceNet.slice(1), 'documented_suspension')
    const runs = createPayrollRunService()
    const suspendedRun = await runs.start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const { rows: suspended } = await ownerPool().query<{
      run_status: string; slip_status: string; halt_reason: string | null; net: string; decision_lines: string
    }>(
      `SELECT r.status AS run_status, p.status AS slip_status, p.halt_reason, p.net::text AS net,
              (SELECT count(*)::text FROM payslip_line l WHERE l.payslip_id = p.id AND l.override_id IS NOT NULL) AS decision_lines
         FROM payroll_run r JOIN payslip p ON p.payroll_run_id = r.id
        WHERE r.id = $1 AND p.person_id = $2`,
      [suspendedRun.run_id, month.person.id],
    )
    expect(suspended[0]).toMatchObject({ run_status: 'completed', slip_status: 'suspended', halt_reason: 'negative_net_suspended', net: '0.0000', decision_lines: '0' })
    await runs.freeze(suspendedRun.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, CTX)
    await expect(createSettlementService().assemble({ period: P5_PERIOD_MAY, person_id: month.person.id }, CTX))
      .rejects.toMatchObject({ status: 409 })
    const { rows: openItem } = await ownerPool().query<{ status: string; amount: string }>(
      `SELECT status, amount::text AS amount FROM payroll_negative_net_suspension
        WHERE person_id = $1 AND period_ref = $2`,
      [month.person.id, P5_PERIOD_MAY],
    )
    expect(openItem[0]).toMatchObject({ status: 'open', amount: '59.6200' })

    // PD-624: the month's days are approved before the close (the fixture seeds them captured).
    await approveAttendanceDaysFixture({ departmentId: month.department.id, yearMonth: P5_PERIOD_MAY })
    const close = createAccountingPeriodService()
    const closeCtx = { ...CTX, legalEntityId: month.org.legalEntityId }
    await expect(close.proposeClose(period.id, { reason_code_id: null, note: null }, closeCtx)).resolves.toMatchObject({ status: 'proposed' })
    const approverPeriod = await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-08', status: 'closed' })
    const { rows: approverRows } = await ownerPool().query<{ approved_by: string }>(
      `SELECT approved_by FROM accounting_period WHERE id = $1`,
      [approverPeriod.id],
    )
    await expect(close.approveClose(period.id, { reason_code_id: null, note: null }, { ...closeCtx, actorId: approverRows[0]!.approved_by }))
      .resolves.toMatchObject({ status: 'closed' })

    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-06', status: 'closed' })
    const carryId = await appliedDecision(month.person.id, P5_PERIOD_MAY, sourceNet.slice(1), 'carry_forward')
    const { rows: carryDecision } = await ownerPool().query<{ target_period: string | null }>(
      `SELECT target_period::text FROM payroll_negative_net_decision WHERE override_id = $1`,
      [carryId],
    )
    expect(carryDecision[0]?.target_period).toBe('2026-07')
    const { rows: resolvedSuspension } = await ownerPool().query<{ status: string; resolved_by_override_id: string | null }>(
      `SELECT status, resolved_by_override_id FROM payroll_negative_net_suspension WHERE person_id = $1 AND period_ref = $2`,
      [month.person.id, P5_PERIOD_MAY],
    )
    expect(resolvedSuspension[0]).toMatchObject({ status: 'resolved', resolved_by_override_id: carryId })

    const july = await seedPayrollMonthFixture({
      period: '2026-07', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      hoursPerDay: 8, ssRegisteredWage: '2025.7026', ssEnrolled: true,
      contractId: month.contract.id, personId: month.person.id,
    })
    const julyPeriod = await seedAccountingPeriodFixture({ departmentId: july.department.id, yearMonth: '2026-07' })
    const julyRun = await runs.start({ accounting_period_id: julyPeriod.id, version_kind: 'payment' }, CTX)
    const { rows: carried } = await ownerPool().query<{ n: string; amount: string }>(
      `SELECT count(*)::text AS n, SUM(l.amount)::text AS amount
         FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type = 'carried_negative_net'`,
      [julyRun.run_id, month.person.id],
    )
    expect(carried[0]).toMatchObject({ n: '1', amount: '-59.6200' })
  })

  it('marks a carry decision stale when the rerun net is −40.0000 and opens a fresh halt', async () => {
    const { month, period, sourceNet } = await seedExactNegativeMonth()
    const overrideId = await appliedDecision(month.person.id, P5_PERIOD_MAY, sourceNet.slice(1), 'carry_forward')
    await changeRegisteredWage(month.person.id, '-261.6000')

    const runs = createPayrollRunService()
    const rerun = await runs.start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const { rows: result } = await ownerPool().query<{ run_status: string; slip_status: string; net: string }>(
      `SELECT r.status AS run_status, p.status AS slip_status, SUM(p.net)::text AS net
         FROM payroll_run r JOIN payslip p ON p.payroll_run_id = r.id
        WHERE r.id = $1 AND p.person_id = $2 GROUP BY r.status, p.status`,
      [rerun.run_id, month.person.id],
    )
    expect(result[0], 'a stale +59.6200 must not turn the current −40.0000 into a payable positive net').toMatchObject({
      run_status: 'halted', slip_status: 'halted', net: '-40.0000',
    })
    const { rows: replayedLine } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.override_id = $3`,
      [rerun.run_id, month.person.id, overrideId],
    )
    expect(replayedLine[0]?.n, 'the stale decision line is absent').toBe('0')
    const { rows: stale } = await ownerPool().query<{ status: string; stale_current_net: string; stale_run_id: string }>(
      `SELECT status, stale_current_net::text, stale_run_id FROM payroll_negative_net_decision WHERE override_id = $1`,
      [overrideId],
    )
    expect(stale[0]).toMatchObject({ status: 'stale', stale_current_net: '-40.0000', stale_run_id: rerun.run_id })
    const { rows: audit } = await ownerPool().query<{ reason: string; after: Record<string, unknown> }>(
      `SELECT reason, after FROM audit_event
        WHERE entity_type = 'override' AND entity_id = $1 AND action = 'update'
        ORDER BY at DESC LIMIT 1`,
      [overrideId],
    )
    expect(audit[0]).toMatchObject({
      after: { negative_net_decision_status: 'stale', stale_run_id: rerun.run_id, current_net: '-40.0000' },
    })
    const { rows: queue } = await ownerPool().query<{ status: string; evidence: Record<string, unknown> }>(
      `SELECT status, evidence FROM review_queue_item
        WHERE kind = 'negative_net' AND person_id = $1 AND period = $2 AND status <> 'resolved'
        ORDER BY detected_at DESC LIMIT 1`,
      [month.person.id, P5_PERIOD_MAY],
    )
    expect(queue[0]?.status).toBe('open')
    expect(queue[0]?.evidence).toMatchObject({ stale_decision: { override_id: overrideId, approved_amount: '59.6200', current_net: '-40.0000' } })
    const readable = readContext(month.org.legalEntityId, P5_PERIOD_MAY)
    const runRead = await runs.get(readable, rerun.run_id)
    expect(runRead.notices).toMatchObject([{
      person_id: month.person.id,
      reason: 'negative_net_decision_stale',
      override_id: overrideId,
      approved_amount: '59.6200',
      current_net: '-40.0000',
    }])
    const slipRead = await createPayrollSlipReadService().assembled(readable, month.person.id, P5_PERIOD_MAY)
    expect(slipRead.slips[0]?.negative_net_decision_stale).toEqual({
      override_id: overrideId,
      approved_amount: '59.6200',
      current_net: '-40.0000',
    })

    const june = await seedPayrollMonthFixture({
      period: '2026-06', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      hoursPerDay: 8, ssRegisteredWage: '2025.7026', ssEnrolled: true,
      contractId: month.contract.id, personId: month.person.id,
    })
    const junePeriod = await seedAccountingPeriodFixture({ departmentId: june.department.id, yearMonth: '2026-06' })
    const juneRun = await runs.start({ accounting_period_id: junePeriod.id, version_kind: 'payment' }, CTX)
    const { rows: futureLine } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type = 'carried_negative_net' AND l.override_id = $3`,
      [juneRun.run_id, month.person.id, overrideId],
    )
    expect(futureLine[0]?.n, 'a stale decision contributes no next-month deduction').toBe('0')
  })

  it('pays the current +10.0000 normally and retires the stale carry decision', async () => {
    const { month, period, sourceNet } = await seedExactNegativeMonth()
    const overrideId = await appliedDecision(month.person.id, P5_PERIOD_MAY, sourceNet.slice(1), 'carry_forward')
    await changeRegisteredWage(month.person.id, '-928.2667')

    const rerun = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const { rows } = await ownerPool().query<{ run_status: string; slip_status: string; net: string }>(
      `SELECT r.status AS run_status, p.status AS slip_status, SUM(p.net)::text AS net
         FROM payroll_run r JOIN payslip p ON p.payroll_run_id = r.id
        WHERE r.id = $1 AND p.person_id = $2 GROUP BY r.status, p.status`,
      [rerun.run_id, month.person.id],
    )
    expect(rows[0], 'a +59.6200 line is not applied to an already payable +10.0000 net').toMatchObject({
      run_status: 'completed', slip_status: 'computed', net: '10.0000',
    })
    const { rows: lines } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.override_id = $3`,
      [rerun.run_id, month.person.id, overrideId],
    )
    expect(lines[0]?.n).toBe('0')
    const { rows: stale } = await ownerPool().query<{ status: string; stale_current_net: string }>(
      `SELECT status, stale_current_net::text FROM payroll_negative_net_decision WHERE override_id = $1`,
      [overrideId],
    )
    expect(stale[0]).toMatchObject({ status: 'stale', stale_current_net: '10.0000' })
  })

  it('does not replay stale employer absorption against a changed −40.0000 net', async () => {
    const { month, period, sourceNet } = await seedExactNegativeMonth()
    const overrideId = await appliedDecision(month.person.id, P5_PERIOD_MAY, sourceNet.slice(1), 'employer_absorbs')
    await changeRegisteredWage(month.person.id, '-261.6000')

    const rerun = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const { rows } = await ownerPool().query<{ run_status: string; net: string }>(
      `SELECT r.status AS run_status, SUM(p.net)::text AS net
         FROM payroll_run r JOIN payslip p ON p.payroll_run_id = r.id
        WHERE r.id = $1 AND p.person_id = $2 GROUP BY r.status`,
      [rerun.run_id, month.person.id],
    )
    expect(rows[0], 'the company absorption must match this run\'s exact −40.0000').toMatchObject({ run_status: 'halted', net: '-40.0000' })
    const { rows: line } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payslip_line l JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type = 'employer_absorbed' AND l.override_id = $3`,
      [rerun.run_id, month.person.id, overrideId],
    )
    expect(line[0]?.n).toBe('0')
  })

  it('cancels a stale suspension and re-halts the changed −40.0000 net', async () => {
    const { month, period, sourceNet } = await seedExactNegativeMonth()
    const overrideId = await appliedDecision(month.person.id, P5_PERIOD_MAY, sourceNet.slice(1), 'documented_suspension')
    await changeRegisteredWage(month.person.id, '-261.6000')

    const rerun = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const { rows } = await ownerPool().query<{ run_status: string; slip_status: string; net: string }>(
      `SELECT r.status AS run_status, p.status AS slip_status, SUM(p.net)::text AS net
         FROM payroll_run r JOIN payslip p ON p.payroll_run_id = r.id
        WHERE r.id = $1 AND p.person_id = $2 GROUP BY r.status, p.status`,
      [rerun.run_id, month.person.id],
    )
    expect(rows[0], 'the stale suspension does not hide a newly negative net').toMatchObject({
      run_status: 'halted', slip_status: 'halted', net: '-40.0000',
    })
    const { rows: suspension } = await ownerPool().query<{ status: string; cancelled_by_run_id: string | null }>(
      `SELECT status, cancelled_by_run_id FROM payroll_negative_net_suspension WHERE source_override_id = $1`,
      [overrideId],
    )
    expect(suspension[0]).toMatchObject({ status: 'cancelled', cancelled_by_run_id: rerun.run_id })
  })

  it('voiding an applied carry cancels the obligation and lets the source rerun halt again', async () => {
    const { month, period, sourceNet } = await seedExactNegativeMonth()
    const overrideId = await appliedDecision(month.person.id, P5_PERIOD_MAY, sourceNet.slice(1), 'carry_forward')
    await voidAppliedDecision(overrideId)

    const rerun = await createPayrollRunService().start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const { rows } = await ownerPool().query<{ run_status: string; net: string }>(
      `SELECT r.status AS run_status, SUM(p.net)::text AS net
         FROM payroll_run r JOIN payslip p ON p.payroll_run_id = r.id
        WHERE r.id = $1 AND p.person_id = $2 GROUP BY r.status`,
      [rerun.run_id, month.person.id],
    )
    expect(rows[0]).toMatchObject({ run_status: 'halted', net: '-59.6200' })
    const { rows: decision } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM payroll_negative_net_decision WHERE override_id = $1`,
      [overrideId],
    )
    expect(decision[0]?.status).toBe('voided')
    const { rows: carry } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM payroll_carried_negative_net WHERE override_id = $1`,
      [overrideId],
    )
    expect(carry[0]?.status).toBe('cancelled')
    const { rows: audit } = await ownerPool().query<{ kind: string; actor_id: string }>(
      `SELECT kind, actor_id FROM exception_ledger_entry WHERE override_id = $1 ORDER BY at DESC LIMIT 1`,
      [overrideId],
    )
    expect(audit[0]).toMatchObject({ kind: 'reversal', actor_id: CTX.actorId })
  })

  it('refuses to void an applied carry after its target month is closed', async () => {
    const { month, sourceNet } = await seedExactNegativeMonth()
    const overrideId = await appliedDecision(month.person.id, P5_PERIOD_MAY, sourceNet.slice(1), 'carry_forward')
    await seedAccountingPeriodFixture({ departmentId: month.department.id, yearMonth: '2026-06', status: 'closed' })

    await expect(voidAppliedDecision(overrideId), 'a closed target month preserves the carry decision')
      .rejects.toMatchObject({ code: 'PeriodClosed', status: 409 })
    const { rows } = await ownerPool().query<{ override_status: string; carry_status: string }>(
      `SELECT o.status AS override_status, c.status AS carry_status
         FROM "override" o JOIN payroll_carried_negative_net c ON c.override_id = o.id
        WHERE o.id = $1`,
      [overrideId],
    )
    expect(rows[0]).toMatchObject({ override_status: 'applied', carry_status: 'active' })
  })

  it('refuses to void an applied carry after a completed target payment run consumed it', async () => {
    const { month, sourceNet } = await seedExactNegativeMonth()
    const overrideId = await appliedDecision(month.person.id, P5_PERIOD_MAY, sourceNet.slice(1), 'carry_forward')
    await changeRegisteredWage(month.person.id, '-1925.7026')
    const june = await seedPayrollMonthFixture({
      period: '2026-06', attendanceType: 'شهري', payRateKind: 'monthly', payRate: '600.0000',
      hoursPerDay: 8, ssRegisteredWage: '100.0000', ssEnrolled: true,
      contractId: month.contract.id, personId: month.person.id,
    })
    const junePeriod = await seedAccountingPeriodFixture({ departmentId: june.department.id, yearMonth: '2026-06' })
    const consumedRun = await createPayrollRunService().start({ accounting_period_id: junePeriod.id, version_kind: 'payment' }, CTX)
    const { rows: status } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM payroll_run WHERE id = $1`, [consumedRun.run_id],
    )
    expect(status[0]?.status).toBe('completed')
    await createPayrollRunService().freeze(consumedRun.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, CTX)
    const { rows: frozenStatus } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM payroll_run WHERE id = $1`, [consumedRun.run_id],
    )
    expect(frozenStatus[0]?.status).toBe('frozen')

    await expect(voidAppliedDecision(overrideId), 'a frozen payment version has consumed this obligation')
      .rejects.toMatchObject({ code: 'NegativeNetDecisionLocked', status: 409 })
    const { rows: unchanged } = await ownerPool().query<{ override_status: string; carry_status: string }>(
      `SELECT o.status AS override_status, c.status AS carry_status
         FROM "override" o JOIN payroll_carried_negative_net c ON c.override_id = o.id
        WHERE o.id = $1`,
      [overrideId],
    )
    expect(unchanged[0]).toMatchObject({ override_status: 'applied', carry_status: 'active' })
  })

  it('releases an advance repayment from a halted run before the carry-forward payment version', async () => {
    await seedPayrollRuleLayer()
    await loadPayrollReasonCodes()
    const negative = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      hoursPerDay: 8,
      ssRegisteredWage: '2025.7026',
      ssEnrolled: true,
      workedDays: [4, 5, 6, 7],
    })
    const dueWorker = await seedPayrollMonthFixture({
      org: negative.org,
      departmentId: negative.department.id,
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '2000.0000',
      hoursPerDay: 8,
      ssRegisteredWage: '2000.0000',
      ssEnrolled: true,
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: negative.department.id,
      yearMonth: P5_PERIOD_MAY,
    })

    const advances = createAdvanceService()
    const requested = await advances.request({
      person_id: dueWorker.person.id,
      requested_amount: '250.0000',
      pay_cycle_id: null,
      request_window_id: null,
      statement_ref: null,
      issue_date: '2026-04-15',
      first_due_period: P5_PERIOD_MAY,
      instalment_mode: 'count',
      instalment_count: 1,
      instalment_amount: null,
    }, CTX)
    const advanceId = requested.advance.id
    await advances.review(advanceId, { approved_amount: null, note: null }, CTX)
    await advances.approve(advanceId, { note: null }, CTX)
    await advances.voucher(advanceId, { voucher_no: 'P5-PD656-HALT-ADV-250', statement_ref: null }, CTX)
    await advances.disburse(advanceId, { channel: 'bank' }, CTX)

    const runs = createPayrollRunService()
    const first = await runs.start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const { rows: firstRun } = await ownerPool().query<{ status: string }>(
      `SELECT status FROM payroll_run WHERE id = $1`,
      [first.run_id],
    )
    const { rows: negativeSlip } = await ownerPool().query<{ net: string }>(
      `SELECT SUM(net)::text AS net FROM payslip WHERE payroll_run_id = $1 AND person_id = $2`,
      [first.run_id, negative.person.id],
    )
    expect(firstRun[0]?.status).toBe('halted')
    expect(negativeSlip[0]?.net).toBe('-59.6200')

    const { rows: firstPosting } = await ownerPool().query<{ payroll_run_id: string; amount: string }>(
      `SELECT p.payroll_run_id, pl.amount::text AS amount
         FROM advance_installment ai
         JOIN payslip_line pl ON pl.id = ai.posted_payslip_line_id
         JOIN payslip p ON p.id = pl.payslip_id
        WHERE ai.advance_id = $1 AND ai.sequence = 1`,
      [advanceId],
    )
    expect(firstPosting[0]).toEqual({ payroll_run_id: first.run_id, amount: '250.0000' })

    await appliedDecision(negative.person.id, P5_PERIOD_MAY, negativeSlip[0]!.net.slice(1), 'carry_forward')
    const retry = await runs.start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const { rows: retryLines } = await ownerPool().query<{ count: string; amount: string }>(
      `SELECT count(*)::text AS count, COALESCE(sum(l.amount), 0)::text AS amount
         FROM payslip p JOIN payslip_line l ON l.payslip_id = p.id
        WHERE p.payroll_run_id = $1 AND p.person_id = $2 AND l.line_type = 'advance_repayment'`,
      [retry.run_id, dueWorker.person.id],
    )
    expect(retryLines[0], 'PD-394: the due whole instalment is recalculated once in the successor run')
      .toEqual({ count: '1', amount: '250.0000' })

    const { rows: currentPosting } = await ownerPool().query<{ payroll_run_id: string; amount: string }>(
      `SELECT p.payroll_run_id, pl.amount::text AS amount
         FROM advance_installment ai
         JOIN payslip_line pl ON pl.id = ai.posted_payslip_line_id
         JOIN payslip p ON p.id = pl.payslip_id
        WHERE ai.advance_id = $1 AND ai.sequence = 1`,
      [advanceId],
    )
    expect(currentPosting[0]).toEqual({ payroll_run_id: retry.run_id, amount: '250.0000' })
    const { rows: deductionLedger } = await ownerPool().query<{
      status: string
      payroll_run_id: string
      payslip_line_id: string | null
    }>(
      `SELECT status, payroll_run_id, payslip_line_id
         FROM person_month_deduction
        WHERE person_id = $1 AND year_month = $2 AND line_type = 'advance_repayment'`,
      [dueWorker.person.id, P5_PERIOD_MAY],
    )
    expect(deductionLedger, 'PD-388 keeps one person-month deduction row').toHaveLength(1)
    expect(deductionLedger[0]?.status).toBe('posted')
    expect(deductionLedger[0]?.payroll_run_id).toBe(retry.run_id)
    expect(deductionLedger[0]?.payslip_line_id).toBeTruthy()

    await runs.freeze(retry.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, CTX)
    const { rows: runSlip } = await ownerPool().query<{
      net: string
      deductions: string
      truncated_net: string
      repayment_count: string
    }>(
      `SELECT p.net::text AS net, p.deductions::text AS deductions,
              trunc(p.net, 2)::text AS truncated_net,
              (SELECT count(*)::text FROM payslip_line l
                WHERE l.payslip_id = p.id AND l.line_type = 'advance_repayment') AS repayment_count
         FROM payslip p
        WHERE p.payroll_run_id = $1 AND p.person_id = $2`,
      [retry.run_id, dueWorker.person.id],
    )
    expect(runSlip[0]?.repayment_count).toBe('1')

    const settlements = createSettlementService()
    const assembled = await settlements.assemble({ period: P5_PERIOD_MAY, person_id: dueWorker.person.id }, CTX)
    const settled = await settlements.settle(assembled.settlement.id, CTX)
    expect(settled.settlement.deductions).toBe(runSlip[0]?.deductions)
    expect(settled.settlement.net).toBe(runSlip[0]?.net)
    expect(settled.settlement.net_payable).toBe(runSlip[0]?.truncated_net)
  })
})

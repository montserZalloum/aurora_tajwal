import { describe, expect, it } from 'vitest'
import { createPayrollOverrideService, createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { loadPayrollReasonCodes } from '../../../db/seed/p5/reason-codes.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

const CTX: WriteContext = {
  actorId: 'p5-override-inv12-proposer',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-override-inv12-final-net',
}

async function seedNegativeProneMonth(registeredWage: string) {
  await seedPayrollRuleLayer()
  await loadPayrollReasonCodes()
  const month = await seedPayrollMonthFixture({
    period: P5_PERIOD_MAY,
    attendanceType: 'شهري',
    payRateKind: 'monthly',
    payRate: '600.0000',
    hoursPerDay: 8,
    workedDays: [4, 5, 6, 7],
    ssRegisteredWage: registeredWage,
    ssEnrolled: true,
  })
  const period = await seedAccountingPeriodFixture({
    departmentId: month.department.id,
    yearMonth: P5_PERIOD_MAY,
  })
  return { month, period }
}

async function applyNegativeNetDecision(personId: string, appliedValue: string, suffix: string) {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM reason_code WHERE system_key = 'payroll.negative_net.employer_absorbs' AND domain = 'payroll'`,
  )
  const reasonCode = rows[0]
  if (!reasonCode) throw new Error('missing seeded payroll reason RC-P09')
  const overrides = createPayrollOverrideService()
  const proposal = await overrides.propose(
    {
      subject: { person_id: personId, period_ref: P5_PERIOD_MAY },
      applied_value: appliedValue,
      reason_code_id: reasonCode.id,
      decision: 'employer_absorbs',
      note: `قرار صافي سالب ${suffix}`,
    },
    CTX,
  )
  await overrides.approve(proposal.id, { ...CTX, actorId: 'p5-override-inv12-approver' })
  await overrides.apply(proposal.id, CTX)
  return proposal.id
}

async function applySsOverride(lineId: string, appliedValue: string, suffix: string) {
  const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: `INV12-${suffix}` })
  const overrides = createPayrollOverrideService()
  const proposed = await overrides.propose(
    { subject: { payslip_line: lineId }, applied_value: appliedValue, reason_code_id: reasonCodeId, note: 'قرار معتمد بعد المراجعة' },
    CTX,
  )
  await overrides.approve(proposed.id, { ...CTX, actorId: 'p5-override-inv12-approver' })
  await overrides.apply(proposed.id, CTX)
  return proposed.id
}

describe('p5 gate · INV-12 evaluates the net after applied overrides', () => {
  it('halts a re-run when an applied deduction override makes the final summed net negative', async () => {
    const { month, period } = await seedNegativeProneMonth('1000.0000')
    const runs = createPayrollRunService()
    const first = await runs.start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const { rows: sourceLines } = await ownerPool().query<{ id: string; net: string }>(
      `SELECT l.id, p.net::text AS net FROM payslip_line l
         JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND l.line_type = 'ss_employee'`,
      [first.run_id],
    )
    expect(sourceLines).toHaveLength(1)
    expect(Number(sourceLines[0]?.net), 'the source run starts with a non-negative net').toBeGreaterThanOrEqual(0)

    await applySsOverride(sourceLines[0]!.id, '200.0000', 'NEGATIVE')
    const rerun = await runs.start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const { rows: result } = await ownerPool().query<{
      run_status: string
      status: string
      halt_reason: string | null
      net: string
    }>(
      `SELECT r.status AS run_status, p.status, p.halt_reason, p.net::text AS net
         FROM payslip p JOIN payroll_run r ON r.id = p.payroll_run_id
        WHERE r.id = $1 AND p.person_id = $2`,
      [rerun.run_id, month.person.id],
    )
    expect(result[0]).toMatchObject({
      run_status: 'halted',
      status: 'halted',
      halt_reason: 'negative_net',
    })
    expect(Number(result[0]?.net), 'the final re-applied net is negative').toBeLessThan(0)
    const { rows: settlements } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM settlement WHERE person_id = $1 AND period_ref = $2`,
      [month.person.id, P5_PERIOD_MAY],
    )
    expect(settlements[0]?.count, 'a negative final net has no settlement to pay').toBe('0')
  })

  it('does not re-halt a negative-net person after the payroll decision flow resolves its queue item', async () => {
    const { month, period } = await seedNegativeProneMonth('3000.0000')
    const runs = createPayrollRunService()
    const first = await runs.start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const { rows: sourceLines } = await ownerPool().query<{ id: string; net: string }>(
      `SELECT l.id, p.net::text AS net FROM payslip_line l
         JOIN payslip p ON p.id = l.payslip_id
        WHERE p.payroll_run_id = $1 AND l.line_type = 'ss_employee'`,
      [first.run_id],
    )
    expect(Number(sourceLines[0]?.net), 'the first run is negative before the decision').toBeLessThan(0)
    const { rows: originalQueue } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM review_queue_item
        WHERE kind = 'negative_net' AND person_id = $1 AND period = $2 AND status <> 'resolved'`,
      [month.person.id, P5_PERIOD_MAY],
    )
    expect(originalQueue).toHaveLength(1)

    const appliedOverrideId = await applyNegativeNetDecision(
      month.person.id,
      sourceLines[0]!.net.slice(1),
      'RECOVER',
    )
    const { rows: decisionQueue } = await ownerPool().query<{
      status: string
      resolution_kind: string
      override_id: string
    }>(
      `SELECT status, resolution_kind, resolution_ref->>'payroll_override_id' AS override_id
         FROM review_queue_item WHERE id = $1`,
      [originalQueue[0]!.id],
    )
    expect(decisionQueue[0]).toMatchObject({
      status: 'resolved',
      resolution_kind: 'override_applied',
      override_id: appliedOverrideId,
    })

    const rerun = await runs.start({ accounting_period_id: period.id, version_kind: 'payment' }, CTX)
    const { rows: result } = await ownerPool().query<{
      run_status: string
      status: string
      halt_reason: string | null
      net: string
      halt_reasons: Array<Record<string, unknown>>
    }>(
      `SELECT r.status AS run_status, r.halt_reasons, p.status, p.halt_reason, p.net::text AS net
         FROM payslip p JOIN payroll_run r ON r.id = p.payroll_run_id
        WHERE r.id = $1 AND p.person_id = $2`,
      [rerun.run_id, month.person.id],
    )
    expect(result[0]).toMatchObject({ run_status: 'completed', status: 'computed', halt_reason: null })
    expect(Number(result[0]?.net), 'the final re-applied net is non-negative').toBeGreaterThanOrEqual(0)
    expect(result[0]?.halt_reasons).not.toContainEqual(
      expect.objectContaining({ person_id: month.person.id, reason: 'negative_net' }),
    )
    const { rows: reopenedQueue } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM review_queue_item
        WHERE kind = 'negative_net' AND person_id = $1 AND period = $2 AND status <> 'resolved'`,
      [month.person.id, P5_PERIOD_MAY],
    )
    expect(reopenedQueue[0]?.count, 'the resolved decision is not reopened by this run').toBe('0')
  })
})

import { SCOPE_LEVELS } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import {
  createPayrollComputeJobHandler,
  createPayrollRunService,
} from '../../../src/money/payroll/index.js'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'
import { seedPayCycleFixture, seedPayrollMonthFixture, seedPayrollRuleLayer } from '../../fixtures/p5/index.js'
import type { RuleSpec } from '../../fixtures/p0/index.js'
import { payModelTemplateId } from '../../../db/seed/templates.js'
import { ownerPool } from '../../setup.js'

/**
 * PD-629 — money never lands in a locked month. Payment-run START and settlement SETTLE
 * refuse (409 `BookingMonthLocked`) when the settlement-booking month — a free-date cycle's
 * END month (PD-441) — is `proposed`/`closed` for the department. A 13 Apr → 17 May cycle is
 * refused only by May's state; April's is irrelevant; `reopened` is not locked.
 *
 * The world is the J1 shape (one participant, one contract across both halves, flat_cycle).
 */

const CTX: WriteContext = {
  actorId: 'pd629-actor',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'pd629-booking-month-lock',
}
const APPROVER = 'pd629-approver'
const HOUR = 3600

const FLAT_CYCLE_COHORT: RuleSpec = {
  kind: 'pay_model',
  targeting: {
    all: [
      { attr: 'legal_entity', op: 'eq', value: 'TAJWAL' },
      { attr: 'attendance_type', op: 'eq', value: 'يوميات' },
    ],
  },
  priority: 2,
  scopeLevel: SCOPE_LEVELS.system,
  templateId: payModelTemplateId('flat_cycle'),
  parameters: { standard_day_hours: 12 },
}

type PeriodState = 'open' | 'proposed' | 'closed' | 'reopened'

async function seedCycleWorld(): Promise<{ cycleId: string; personId: string; departmentId: string }> {
  await seedPayrollRuleLayer({ extraRules: [FLAT_CYCLE_COHORT] })
  const a = await seedPayrollMonthFixture({
    period: '2026-04',
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '40.0000',
    restWeekdays: [],
    workedDays: [],
    secondsByDay: { 13: 8 * HOUR, 14: 8 * HOUR },
    contractFrom: '2026-04-13',
    contractTo: '2026-04-30',
    primary: true,
    classify: false,
    approvalState: 'unsigned',
  })
  await seedPayrollMonthFixture({
    period: '2026-05',
    contractId: a.contract.id,
    personId: a.person.id,
    attendanceType: 'يوميات',
    payRateKind: 'daily',
    payRate: '40.0000',
    restWeekdays: [],
    workedDays: [],
    secondsByDay: { 1: 8 * HOUR },
    org: a.org,
    contractTo: '2026-05-17',
    classify: false,
    approvalState: 'unsigned',
  })
  const classifier = createClassificationRunner()
  for (const period of ['2026-04', '2026-05']) {
    await classifier.run({ scope: 'contract', ref: a.contract.id, period }, CTX)
    await completeDepartmentDaysFixture({ departmentId: a.department.id, yearMonth: period })
  }
  // Approval updates the attendance display projection, which classification fingerprints.
  // Refresh that projection while both periods are still open so the PD-629 case isolates
  // the cycle's END-month booking lock when April is later closed.
  for (const period of ['2026-04', '2026-05']) {
    await classifier.run({ scope: 'contract', ref: a.contract.id, period }, CTX)
  }
  const cycle = await seedPayCycleFixture({
    kind: 'free_date',
    periodStart: '2026-04-13',
    periodEnd: '2026-05-17',
    endMode: 'planned_editable',
    status: 'open',
    declaredStandardDayHours: 12,
    participants: [
      { contractId: a.contract.id, personId: a.person.id, routing: 'direct', personalDailyRate: '40.0000' },
    ],
  })
  const { rows } = await ownerPool().query<{ department_id: string }>(
    `SELECT department_id FROM employment_contract WHERE id = $1`,
    [a.contract.id],
  )
  const departmentId = rows[0]?.department_id
  if (!departmentId) throw new Error('fixture contract has no department')
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, created_by)
     VALUES ($1, 'staff', $1, $1, 'active', 'pd629'), ($2, 'staff', $2, $2, 'active', 'pd629')
     ON CONFLICT (id) DO NOTHING`,
    [CTX.actorId, APPROVER],
  )
  return { cycleId: cycle.id, personId: a.person.id, departmentId }
}

/** Upserts the (department, month) period into `state`, attributed as 0502's CHECKs require. */
async function setPeriod(departmentId: string, yearMonth: string, state: PeriodState): Promise<void> {
  await ownerPool().query(
    `INSERT INTO accounting_period
       (id, department_id, year_month, status, proposed_by, approved_by, closed_at, reopened_count)
     VALUES ('APER-PD629-' || $2, $1, $2, $3,
             CASE WHEN $3 IN ('proposed', 'closed') THEN $4 END,
             CASE WHEN $3 = 'closed' THEN $5 END,
             CASE WHEN $3 = 'closed' THEN now() END,
             CASE WHEN $3 = 'reopened' THEN 1 ELSE 0 END)
     ON CONFLICT (department_id, year_month) DO UPDATE
        SET status = EXCLUDED.status, proposed_by = EXCLUDED.proposed_by,
            approved_by = EXCLUDED.approved_by, closed_at = EXCLUDED.closed_at,
            reopened_count = EXCLUDED.reopened_count`,
    [departmentId, yearMonth, state, CTX.actorId, APPROVER],
  )
}

async function startAndCompute(cycleId: string): Promise<void> {
  const started = await createPayrollRunService().start({ pay_cycle_id: cycleId, version_kind: 'payment' }, CTX)
  await createPayrollComputeJobHandler().handle({
    run_id: started.run_id,
    actor_id: CTX.actorId,
    actor_role: CTX.actorRole,
    realm: 'staff',
    request_id: CTX.requestId,
  })
  // PD-656: settlement may assemble slips only from a frozen payment-version run.
  await createPayrollRunService().freeze(started.run_id, { reason: 'اعتماد النسخة النهائية قبل التسوية' }, CTX)
}

describe('PD-629 · payment start and settle refuse a proposed/closed settlement-booking month', () => {
  it('April (the cycle start month) closed → the 13 Apr–17 May cycle still starts and settles', async () => {
    const world = await seedCycleWorld()
    await setPeriod(world.departmentId, '2026-04', 'closed')

    await startAndCompute(world.cycleId)
    const settlements = createSettlementService()
    const assembled = await settlements.assemble({ pay_cycle_id: world.cycleId, person_id: world.personId }, CTX)
    expect(assembled.settlement.period_ref, 'booked in the END month (PD-441)').toBe('2026-05')
    const settled = await settlements.settle(assembled.settlement.id, CTX)
    expect(settled.settlement.status).toBe('settled')
  })

  it('May (the booking month) proposed → start is refused with BookingMonthLocked naming May', async () => {
    const world = await seedCycleWorld()
    await setPeriod(world.departmentId, '2026-05', 'proposed')

    await expect(
      createPayrollRunService().start({ pay_cycle_id: world.cycleId, version_kind: 'payment' }, CTX),
    ).rejects.toMatchObject({
      code: 'BookingMonthLocked',
      status: 409,
      messageAr: expect.stringContaining('2026-05'),
    })
  })

  it('May proposed/closed after assembly → settle is refused; nothing settles', async () => {
    const world = await seedCycleWorld()
    await startAndCompute(world.cycleId)
    const settlements = createSettlementService()
    const assembled = await settlements.assemble({ pay_cycle_id: world.cycleId, person_id: world.personId }, CTX)

    for (const state of ['proposed', 'closed'] as const) {
      await setPeriod(world.departmentId, '2026-05', state)
      await expect(settlements.settle(assembled.settlement.id, CTX)).rejects.toMatchObject({
        code: 'BookingMonthLocked',
        status: 409,
        messageAr: expect.stringContaining('شهر 2026-05'),
      })
    }
    const { rows } = await ownerPool().query<{ status: string; n: string }>(
      `SELECT s.status, (SELECT count(*) FROM payment_instruction WHERE settlement_id = s.id)::text AS n
         FROM settlement s WHERE s.id = $1`,
      [assembled.settlement.id],
    )
    expect(rows[0]).toEqual({ status: 'assembled', n: '0' })
  })

  it('May reopened → start and settle are allowed (reopened is not locked)', async () => {
    const world = await seedCycleWorld()
    await setPeriod(world.departmentId, '2026-05', 'reopened')

    await startAndCompute(world.cycleId)
    const settlements = createSettlementService()
    const assembled = await settlements.assemble({ pay_cycle_id: world.cycleId, person_id: world.personId }, CTX)
    const settled = await settlements.settle(assembled.settlement.id, CTX)
    expect(settled.settlement.status).toBe('settled')
  })
})

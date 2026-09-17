import { describe, expect, it } from 'vitest'
import { createPayrollComputeJobHandler, createPayrollRunService } from '../../../src/money/payroll/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import {
  P5_PERIOD_MAY,
  personMonthDeductionRows,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'

/**
 * `gates/p5/ss-reservation-when-primary-period-unrun.spec.ts` — `gate.md:101` (§2.3):
 *
 *   > `ss-distinct-days-two-contracts.spec.ts` · **`ss-reservation-when-primary-period-unrun.spec.ts`**
 *   > · … | 8 real days = 8; **reservation visible then posted**; warnings; the ceiling row
 *
 * `docs/PRD.md:1767-1773` (§5.5.6 v1.1): «if target's accounting_period has not run yet:
 * reserve the deduction, visibly, and post when it runs». `spec.md:88-91`: «A run whose
 * primary slip is NOT in its own accounting period **reserves** the deduction and posts it
 * when the primary period runs; the reservation is **visible**, so the deduction can never be
 * silently lost either.» The ledger is `person_month_deduction(status ∈ {reserved, posted})`
 * with `UNIQUE (person_id, year_month, line_type)` — PRD-INV-20 (`spec.md:121-131`).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPayrollRunService()` throws
 *   `owedBy('PayrollRunService', 'P5-T05')`.
 * - **Reaches the writer.** The primary and sibling contracts are the SUBJECT; the
 *   `person_month_deduction` rows and their status transitions are the run's outcomes.
 * - **Golden not from the SUT.** «reserved, visible, then posted» is PRD.md:1767-1773 and
 *   spec.md:88-91.
 * - **Negative control is reachable.** The sibling's period runs FIRST, so the reservation is
 *   the reachable state; running the primary second is what must flip it to posted.
 * - **Pins sourced.** gate.md:101; PRD.md:1767-1773; spec.md:88-91,121-131.
 * - **Tenancy probe: N/A.** In-process run, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-ss-reservation',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-gate-ss-reservation',
}

async function runPayment(departmentId: string): Promise<void> {
  const period = await seedAccountingPeriodFixture({ departmentId, yearMonth: P5_PERIOD_MAY })
  const started = await createPayrollRunService().start(
    { accounting_period_id: period.id, version_kind: 'payment' },
    CTX,
  )
  await createPayrollComputeJobHandler().handle({
    run_id: started.run_id,
    actor_id: CTX.actorId,
    actor_role: CTX.actorRole,
    realm: 'staff',
    request_id: CTX.requestId,
  })
}

describe('gate p5 · ss-reservation-when-primary-period-unrun: reserved visibly, then posted', () => {
  it('the sibling run reserves the deduction; the primary run posts it', async () => {
    await seedPayrollRuleLayer()
    // The PRIMARY contract lives in department A, whose period has not run yet.
    const primary = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '1000.0000',
      hoursPerDay: 8,
      ssEnrolled: true,
      ssRegisteredWage: '1000.0000',
      primary: true,
    })
    // The SIBLING contract lives at a DIFFERENT post (a distinct org is required: the
    // exclusion constraint keys on person × site × department × title).
    const siblingOrg = await seedOrgFixture({ n: 2 })
    const sibling = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '800.0000',
      hoursPerDay: 8,
      ssEnrolled: true,
      ssRegisteredWage: '1000.0000',
      personId: primary.person.id,
      org: siblingOrg,
      departmentId: siblingOrg.openDepartmentId,
    })

    // The sibling's period runs FIRST — the primary's has not.
    // RED HERE: `PayrollRunService is not implemented yet — P5-T05 owes it`.
    await runPayment(sibling.department.id)
    const reserved = await personMonthDeductionRows(primary.person.id, P5_PERIOD_MAY)
    expect(reserved.length, 'the reservation is VISIBLE, never silently dropped').toBeGreaterThan(0)
    expect(reserved.some((row) => row.status === 'reserved')).toBe(true)
    expect(reserved.some((row) => row.status === 'posted')).toBe(false)

    // The primary's period now runs: the reservation converts to posted, and it is STILL the
    // same single row per (person, month, type) — the UNIQUE key is the mechanism.
    await runPayment(primary.department.id)
    const posted = await personMonthDeductionRows(primary.person.id, P5_PERIOD_MAY)
    expect(posted.some((row) => row.status === 'posted')).toBe(true)
    expect(posted.filter((row) => row.line_type === 'ss_employee')).toHaveLength(1)
  })
})

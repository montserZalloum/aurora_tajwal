import type { ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  HOUR,
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollMonthFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { freezePaymentRunForTest } from '../../support/freeze-payroll-run.js'

/**
 * PD-656 re-pin: settlement reads only a frozen payment run. A halted PERSON'S slip stays
 * excluded inside that run; one halted slip does not exclude another person's computed slip.
 *
 * Sources, line by line:
 *   · spec.md:389-396 (§2.1 compute) — `halt(person, reason) -- slip status halted`; the
 *     person-level pass «halt[s] the PERSON on negative»; `run.status := completed (or
 *     halted if any halt)`. The run's `halted` is the ROLL-UP of its persons' halts; every
 *     other person's slip is `computed`, exactly as in a completed run.
 *   · PD-656 / F-1 — only a frozen payment run is a settlement source.
 *   · spec.md:620 (INV-12) — a negative summed net «halts the person into
 *     `review_queue(negative_net)`».
 *   · settlement.service.ts — the assemble selects only the frozen payment version; it
 *     excludes halted slips within that run while settling computed slips.
 *
 * ## §2.5 A — the checks this file answers
 * - **Reaches the writer.** The frozen payment run, computed slip and halted slip are the
 *   SUBJECT; settlement assembly and `net_payable` are the service's OUTCOME.
 * - **Reaches the writer.** The halted run, the computed slip and the halted slip are the
 *   SUBJECT (seedPayslipFixture is permitted for settlement specs); the settlement row and
 *   its `net_payable` are the service's OUTCOME.
 * - **Golden not from the SUT.** 600.0000 net ⇒ 600.00 net_payable is INV-6's second cut.
 * - **Negative control is reachable.** The halted person's own assemble stays 409 — the
 *   slip-status filter, not the run-status one, is what excludes a halt.
 * - **Pins sourced.** spec.md:389-396, :601-603, :620.
 * - **Tenancy probe: N/A here** — reopen-then-reassemble.spec.ts pins the route's 404.
 */

const CTX: WriteContext = {
  actorId: 'p5-halted-run-assemble',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-halted-run-assemble',
}

describe('p5 gate · a frozen payment settlement excludes only the halted person', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('person A (computed) assembles and settles at 600.00; person B (halted negative_net) stays 409', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    const a = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const b = await seedPayrollMonthFixture({
      period: P5_PERIOD_MAY,
      attendanceType: 'شهري',
      payRateKind: 'monthly',
      payRate: '600.0000',
      classify: false,
      workedDays: [],
    })
    const period = await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'open',
    })
    const run = await seedPayrollRunFixture({
      versionKind: 'payment',
      accountingPeriodId: period.id,
      sequence: 1,
      status: 'completed',
    })
    await seedPayslipFixture({
      payrollRunId: run.id,
      personId: a.person.id,
      contractId: a.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      lines: [
        { lineType: 'basic', hourClass: 'basic', quantitySeconds: 208 * HOUR, exactAmount: '600.0000' },
      ],
    })
    await seedPayslipFixture({
      payrollRunId: run.id,
      personId: b.person.id,
      contractId: b.contract.id,
      periodRef: P5_PERIOD_MAY,
      gross: '0.0000',
      deductions: '0.0000',
      net: '0.0000',
      status: 'halted',
      haltReason: 'negative_net',
    })

    await freezePaymentRunForTest(run.id, CTX)

    const service = createSettlementService()
    const assembled = await service.assemble({ period: P5_PERIOD_MAY, person_id: a.person.id }, CTX)
    expect(assembled.settlement.net, 'the computed slip is aggregated').toBe('600.0000')
    expect(assembled.settlement.person_name_ar).toBe(a.person.nameAr)
    expect(assembled.settlement.master_job_number).toBe(a.person.masterJobNumber)
    const settled = await service.settle(assembled.settlement.id, CTX)
    expect(settled.settlement.net_payable, 'INV-6 second cut').toBe('600.00')
    expect(settled.settlement.settled_by_display_name).toBe(CTX.actorId)

    // The halted person: excluded by the SLIP status, so the same call is the 409 the
    // service reserves for «a settlement never invents slips».
    await expect(
      service.assemble({ period: P5_PERIOD_MAY, person_id: b.person.id }, CTX),
    ).rejects.toMatchObject({ status: 409 })

    const { agent } = await app.asStaff()
    const response = await agent
      .post('/api/settlements')
      .set('Idempotency-Key', 'p5-halted-run-assemble-b')
      .send({ period: P5_PERIOD_MAY, person_id: b.person.id })
    expect(response.status, `the route answers the halted person 409 — got ${response.status} (${response.text})`).toBe(409)
    expect((response.body as ErrorEnvelope).code).toBe('ValidationFailed')
  })
})

import type { ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createOverrideService } from '../../../src/kernel/audit/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedAccountingPeriodFixture,
  seedPayrollRuleLayer,
} from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * `gate.md` §2.3 row (`gate.md:107`), `override-apply-blocked-after-close.spec.ts`:
 *
 *   > third meeting §5.2
 *
 * `spec.md:369-374` (§1.8) and `spec.md:616` (§2.18): `apply()` is «REJECTED with 409
 * `PeriodClosed` when `accounting_period.status ∈ {closed}` — after close the path is فروقات
 * (`settlement_component` in the next period), never an edit». `PeriodClosed` carries
 * `{period_id, year_month, status}` in `details` (`errors.ts:462-473`).
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `POST /api/overrides/{id}/apply` is unregistered, so it
 *   answers 404; the spec asserts the FUTURE 409 `PeriodClosed` — red with
 *   `expected 409, got 404`, never `expect(status).toBe(404)`.
 * - **Reaches the writer.** The refusal is the payroll override service's; the override
 *   (approved, apply-able) is seeded through the phase-0 KERNEL service — a real writer.
 * - **Golden not from the SUT.** The rule is `spec.md:369-374,616`; the error is
 *   `errors.ts:462-473`.
 * - **Negative control is reachable.** The override IS approved and the period IS closed, so a
 *   service that ignored the close would apply it. The same override outside a close is
 *   `override-writes-ledger.spec.ts`'s subject.
 * - **Pins sourced.** 409 `PeriodClosed` (`spec.md:616`); 404 tenancy (ORCHESTRATION §2.5 A).
 * - **Tenancy probe.** `POST /api/overrides/{id}/apply` addresses an entity-scoped row by id
 *   — one call as `asStaffOf(second.id)`.
 */

describe('p5 gate · an approved override cannot be applied after the month is closed', () => {
  let app: TestApp
  let second: SecondLegalEntity

  beforeAll(async () => {
    app = await createTestApp()
    second = await seedSecondLegalEntity()
  })

  afterAll(async () => {
    await second?.cleanup()
    await app?.close()
  })

  it('POST /overrides/{id}/apply on a closed period answers 409 PeriodClosed (RED: route unregistered)', async () => {
    await seedPayrollRuleLayer()
    const org = await seedOrgFixture()
    await seedAccountingPeriodFixture({
      departmentId: org.openDepartmentId,
      yearMonth: P5_PERIOD_MAY,
      status: 'closed',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'OVRCLOSE' })
    const kernel = createOverrideService()
    const proposed = await kernel.propose({
      subjectRef: { payslip_line: 'P5-OVR-CLOSED-LINE' },
      computedValue: '208.0000',
      appliedValue: '210.0000',
      moneyEffect: '4.8387',
      reasonCodeId,
      note: 'القسم يقول 210',
      proposedBy: 'p5-actor',
    })
    await kernel.approve(proposed.id, 'p5-approver', 'موافقة')

    const { agent } = await app.asStaff()
    const response = await agent
      .post(`/api/overrides/${proposed.id}/apply`)
      .set('Idempotency-Key', 'p5-override-apply-closed-1')
      .send({})
    expect(
      response.status,
      `apply after close is 409 PeriodClosed — got ${response.status} (${response.text})`,
    ).toBe(409)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code, 'errors.ts:462-473').toBe('PeriodClosed')
    const details = envelope.details as { status?: string } | undefined
    expect(details?.status, 'the closed status is named in the details').toBe('closed')
  })

  it('override apply is tenancy-scoped — a second-entity session gets 404 (PD-191)', async () => {
    await seedPayrollRuleLayer()
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'OVRCLOSE2' })
    const kernel = createOverrideService()
    const proposed = await kernel.propose({
      subjectRef: { payslip_line: 'P5-OVR-TENANCY-LINE' },
      computedValue: '1.0000',
      appliedValue: '2.0000',
      moneyEffect: '1.0000',
      reasonCodeId,
      note: 'تينَنسي',
      proposedBy: 'p5-actor',
    })
    await kernel.approve(proposed.id, 'p5-approver', 'موافقة')

    const control = await app.asStaff()
    const controlResponse = await control.agent.post(`/api/overrides/${proposed.id}/apply`).send({})
    expect(
      controlResponse.status,
      'route not registered yet — red for the right reason until P5-T16 lands',
    ).not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.post(`/api/overrides/${proposed.id}/apply`).send({})
    expect(response.status, 'never 403 — a foreign row is a row that does not exist').not.toBe(403)
    expect(response.status, 'a foreign-entity override is an override that does not exist').toBe(404)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code).toBe('NotFoundException')
  })
})

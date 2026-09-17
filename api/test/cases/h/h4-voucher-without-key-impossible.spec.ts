import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ErrorEnvelope } from '@tajwal/contracts'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedAdvanceFixture } from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * Case H4 — `gate.md` §2.2 row `h4-voucher-without-key-impossible.spec.ts` (gate.md:68):
 *
 *   > `INV-17`
 *
 * Sources, line by line:
 *   · requirements.md:566 (case H4) — «16/206 vouchers without employee numbers (780 JOD)
 *     — permanently un-deductible».
 *   · spec.md:665 (§4) — «voucher requires `voucher_no` + person (INV-17)».
 *   · spec.md:825 (§8) — `voucher_no NOT NULL` + `CHECK (voucher_no <> '')`,
 *     `person_id NOT NULL` FK — `INV-17` asserted here.
 *   · `voucherAdvanceSchema` (`packages/contracts/src/payroll/advance.ts:54-57`) —
 *     `voucher_no: z.string().min(1)`, so an empty voucher is a Zod refusal.
 *   · CONVENTIONS §4 / PD-178: a Zod refusal answers 422 `ValidationFailed`.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** The route case's control asserts `status !== 404` on
 *   today's unregistered route (ORCHESTRATION §2.5 A's sanctioned red); the same-entity
 *   control fails and the 422 is never reached.
 * - **Reaches the writer.** The advance row is the SUBJECT; the voucher is the ROUTE's
 *   write, and the empty voucher is what the schema refuses.
 * - **Golden not from the SUT.** «every voucher carries a person key» is INV-17
 *   (requirements.md:566, spec.md:825).
 * - **Negative control is reachable.** The advance EXISTS and the route is addressed by its
 *   id, so the only thing refusing the write is the empty `voucher_no`.
 * - **Pins sourced.** gate.md:68; requirements.md:566; spec.md:665,825; advance.ts:54-57;
 *   422 for a Zod refusal (CONVENTIONS §4, PD-178).
 * - **Tenancy probe.** `POST /advances/{id}/voucher` addresses the row by id: one call as
 *   `asStaffOf(second.legalEntityId)` against the first entity's advance asserts 404.
 */

describe('H4 · a voucher without a key is impossible — POST /advances/{id}/voucher', () => {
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

  function expectTenancy404(response: { status: number; body: unknown; text: string }, where: string): void {
    expect(response.status, `${where}: never 403 (PD-164) — got ${response.status} (${response.text})`).not.toBe(403)
    expect(response.status, `${where}: a foreign-entity row does not exist — got ${response.status} (${response.text})`).toBe(404)
    const envelope = response.body as ErrorEnvelope
    expect(Object.keys(envelope).toSorted()).toEqual(['code', 'details', 'message_ar', 'message_en', 'trace_id'])
    expect(envelope.code).toBe('NotFoundException')
  }

  it('an empty voucher_no is refused 422 — the route today is unregistered', async () => {
    const person = await seedPersonFixture({ n: 401, nameAr: 'سعيد جمعة' })
    const { id } = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '300.0000',
      status: 'approved',
    })
    const staff = await app.asStaff()
    const response = await staff.agent.post(`/api/advances/${id}/voucher`).send({
      voucher_no: '',
      statement_ref: null,
    })

    // RED HERE: the route is not registered yet; the control asserts not-404 and today's real
    // answer (404) fails it.
    expect(
      response.status,
      'route not registered yet — red for the right reason until P5-T11 lands it',
    ).not.toBe(404)
    expect(response.status, `a Zod refusal is 422 — got ${response.status} (${response.text})`).toBe(422)
  })

  it('TENANCY — a first-entity advance is 404 to a second-entity caller', async () => {
    const person = await seedPersonFixture({ n: 402, nameAr: 'سعيد جمعة' })
    const { id } = await seedAdvanceFixture({
      personId: person.id,
      requestedAmount: '300.0000',
      status: 'approved',
    })
    const body = { voucher_no: 'H4-TENANCY-VOUCHER', statement_ref: null }

    // CONTROL FIRST (PD-191): the same-entity call must not 404.
    const control = await app.asStaff()
    const controlResponse = await control.agent.post(`/api/advances/${id}/voucher`).send(body)
    expect(
      controlResponse.status,
      'route not registered yet — red for the right reason until P5-T11 lands it',
    ).not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.post(`/api/advances/${id}/voucher`).send(body)
    expectTenancy404(response, 'POST /advances/{id}/voucher')
  })
})

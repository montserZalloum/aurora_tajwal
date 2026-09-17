import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ErrorEnvelope } from '@tajwal/contracts'
import { createPaymentInstructionService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { P5_PERIOD_MAY, seedPaymentInstructionFixture, seedSettlementFixture } from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * Case I4 — `gate.md` §2.2 row `i4-wallet-channel-schema.spec.ts` (gate.md:78):
 *
 *   > Orange Money / Zain Cash with phone; the name/IBAN column misuse is unrepresentable
 *
 * Sources, line by line:
 *   · requirements.md:578 (case I4) — «JPMC wallet rows: اورنج مني/زين كاش in the English-name
 *     column, phone in the IBAN column».
 *   · spec.md:317-318 (§1.7) — `wallet_محفظة ⇒ { provider ∈ {orange_money, zain_cash,
 *     <extensible>}, phone }`.
 *   · spec.md:589 (§2.16) — per-channel required fields validated on write; an incomplete
 *     instruction is LISTED as `incomplete`, not silently paid.
 *   · `walletChannelDataSchema` (`channels.ts:43-46`) — `phone = ^07\d{8}$`; a name is not a
 *     phone.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** The route case's control asserts `status !== 404` on today's
 *   unregistered route; the service case calls `createPaymentInstructionService()`, which throws
 *   `owedBy('PaymentInstructionService', 'P5-T13')`.
 * - **Reaches the writer.** The settlement and instruction are the SUBJECT
 *   (`seedPaymentInstructionFixture` is permitted for channel-schema specs); the 422 and the
 *   `incomplete` status are the route's/service's outcomes.
 * - **Golden not from the SUT.** `{provider, phone}` is spec.md:317-318; the phone shape is
 *   channels.ts:31.
 * - **Negative control is reachable.** A real instruction exists and is addressed by id, so the
 *   name-in-phone body is what is refused, not a missing row.
 * - **Pins sourced.** gate.md:78; requirements.md:578; spec.md:317-318,589; channels.ts:31,43-46;
 *   422 for a Zod refusal (CONVENTIONS §4, PD-178).
 * - **Tenancy probe.** `PUT /payments/{id}/channel-data` addresses the row by id: one call as
 *   `asStaffOf(second.legalEntityId)` against the first entity's instruction asserts 404.
 */

const CTX: WriteContext = {
  actorId: 'p5-i4',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-i4-wallet',
}

describe('I4 · wallet channel schema — Orange Money / Zain Cash with a phone', () => {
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

  async function instruction(n: number): Promise<string> {
    const person = await seedPersonFixture({ n, nameAr: 'عامل محفظة' })
    const { id: settlementId } = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: [`I4-SLIP-${n}`],
      gross: '300.0000',
      deductions: '0.0000',
      net: '300.0000',
      settled: true,
    })
    const { id } = await seedPaymentInstructionFixture({
      settlementId,
      personId: person.id,
      channel: 'wallet',
      channelData: { provider: 'orange_money', phone: '0790000000' },
      status: 'normal',
    })
    return id
  }

  it('a name in the phone field is refused 422 — the route today is unregistered', async () => {
    const instructionId = await instruction(9401)
    const staff = await app.asStaff()
    const response = await staff.agent.put(`/api/payments/${instructionId}/channel-data`).send({
      channel: 'wallet',
      // requirements.md:578: the name where the phone belongs.
      channel_data: { provider: 'zain_cash', phone: 'اورنج مني' },
    })

    // RED HERE: the route is not registered yet; the control asserts not-404 and today's real
    // answer (404) fails it.
    expect(
      response.status,
      'route not registered yet — red for the right reason until P5-T13 lands it',
    ).not.toBe(404)
    expect(response.status, `a Zod refusal is 422 — got ${response.status} (${response.text})`).toBe(422)
  })

  it('a valid wallet {provider, phone} is accepted by the service', async () => {
    const instructionId = await instruction(9402)

    // RED HERE: `PaymentInstructionService is not implemented yet — P5-T13 owes it`.
    const updated = await createPaymentInstructionService().setChannelData(
      instructionId,
      { channel: 'wallet', channel_data: { provider: 'zain_cash', phone: '0790000001' } },
      CTX,
    )
    expect(updated.channel_data, 'the wallet data is stored per channel (spec.md:317)').toMatchObject({
      provider: 'zain_cash',
    })
  })

  it('TENANCY — a first-entity instruction is 404 to a second-entity caller', async () => {
    const instructionId = await instruction(9403)
    const body = { channel: 'wallet', channel_data: { provider: 'orange_money', phone: '0790000002' } }

    // CONTROL FIRST (PD-191): the same-entity call must not 404.
    const control = await app.asStaff()
    const controlResponse = await control.agent.put(`/api/payments/${instructionId}/channel-data`).send(body)
    expect(
      controlResponse.status,
      'route not registered yet — red for the right reason until P5-T13 lands it',
    ).not.toBe(404)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.put(`/api/payments/${instructionId}/channel-data`).send(body)
    expectTenancy404(response, 'PUT /payments/{id}/channel-data')
  })
})

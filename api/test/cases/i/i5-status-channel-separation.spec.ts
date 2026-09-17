import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ErrorEnvelope } from '@tajwal/contracts'
import { createPaymentInstructionService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedLookupsFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { P5_PERIOD_MAY, seedPaymentInstructionFixture, seedSettlementFixture } from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * Case I5 — `gate.md` §2.2 row `i5-status-channel-separation.spec.ts` (gate.md:79):
 *
 *   > 12 bank spellings ⇒ one `bank` lookup; «موقف للمخالصة» in an IBAN column is a
 *     validation error
 *
 * Sources, line by line:
 *   · requirements.md:579 (case I5) — «Maint bank column holds 12 bank spellings + «موقف
 *     للمخالصة» + «تمت المخالصة»; «موقف للمخالصة» also in the IBAN column».
 *   · spec.md:308-311 (§1.7) — FR-PAY-17: «channel and status are SEPARATE FIELDS (today one
 *     column holds 12 bank spellings alongside both statuses)».
 *   · spec.md:350 (§1.7) — `bank(id, name_ar, name_en, swift)` — «§7-7: a LOOKUP, never free
 *     text».
 *   · `bankChannelDataSchema` (`channels.ts:34-39`) — `bank_id` is an id and `iban` matches
 *     `^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$`; an Arabic status is not an IBAN.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** The route case's control asserts `status !== 404` on today's
 *   unregistered route; the service case calls `createPaymentInstructionService()`, which throws
 *   `owedBy('PaymentInstructionService', 'P5-T13')`.
 * - **Reaches the writer.** The settlement and instruction are the SUBJECT; the 422 and the
 *   stored `bank_id` are the route's/service's outcomes.
 * - **Golden not from the SUT.** «a LOOKUP, never free text» is spec.md:350; the 12 spellings
 *   are requirements.md:579.
 * - **Negative control is reachable.** A real instruction exists and is addressed by id, so the
 *   status-in-IBAN body is what is refused, not a missing row.
 * - **Pins sourced.** gate.md:79; requirements.md:579; spec.md:308-311,350; channels.ts:34-39;
 *   422 for a Zod refusal (CONVENTIONS §4, PD-178).
 * - **Tenancy probe.** `PUT /payments/{id}/channel-data` addresses the row by id: one call as
 *   `asStaffOf(second.legalEntityId)` against the first entity's instruction asserts 404.
 */

const CTX: WriteContext = {
  actorId: 'p5-i5',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-i5-status-channel-separation',
}

describe('I5 · status and channel are separate — a status is not an IBAN, a bank is a lookup', () => {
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

  async function instruction(n: number): Promise<{ instructionId: string; personId: string }> {
    const person = await seedPersonFixture({ n, nameAr: 'عامل بنك' })
    const { id: settlementId } = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: [`I5-SLIP-${n}`],
      gross: '300.0000',
      deductions: '0.0000',
      net: '300.0000',
      settled: true,
    })
    const { id } = await seedPaymentInstructionFixture({
      settlementId,
      personId: person.id,
      channel: 'bank',
      channelData: { bank_id: 'I5-BANK', iban: 'JO94CBJO0010000000000131000302', account_name: 'WORKER' },
      status: 'normal',
    })
    return { instructionId: id, personId: person.id }
  }

  it('a status in the IBAN column is refused 422 — the route today is unregistered', async () => {
    const { instructionId } = await instruction(9501)
    const staff = await app.asStaff()
    const response = await staff.agent.put(`/api/payments/${instructionId}/channel-data`).send({
      channel: 'bank',
      // requirements.md:579: «موقف للمخالصة» in the IBAN column.
      channel_data: { bank_id: 'BANK-1', iban: 'موقف للمخالصة', account_name: 'WORKER' },
    })

    // RED HERE: the route is not registered yet; the control asserts not-404 and today's real
    // answer (404) fails it.
    expect(
      response.status,
      'route not registered yet — red for the right reason until P5-T13 lands it',
    ).not.toBe(404)
    expect(response.status, `a Zod refusal is 422 — got ${response.status} (${response.text})`).toBe(422)
  })

  it('a bank instruction stores a bank lookup id, never free text', async () => {
    const { instructionId } = await instruction(9502)
    const lookups = await seedLookupsFixture()

    // RED HERE: `PaymentInstructionService is not implemented yet — P5-T13 owes it`.
    const updated = await createPaymentInstructionService().setChannelData(
      instructionId,
      {
        channel: 'bank',
        channel_data: { bank_id: lookups.bankIds[0], iban: 'JO94CBJO0010000000000131000302', account_name: 'WORKER' },
      },
      CTX,
    )
    expect(
      updated.channel_data.bank_id,
      'spec.md:350 — the bank is a lookup id (FK bank), not one of the 12 spellings',
    ).toBe(lookups.bankIds[0])
  })

  it('TENANCY — a first-entity instruction is 404 to a second-entity caller', async () => {
    const { instructionId } = await instruction(9503)
    const body = {
      channel: 'bank',
      channel_data: { bank_id: 'I5-BANK', iban: 'JO94CBJO0010000000000131000302', account_name: 'WORKER' },
    }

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

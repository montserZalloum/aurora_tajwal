import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ErrorEnvelope } from '@tajwal/contracts'
import { createPaymentInstructionService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedPaymentInstructionFixture,
  seedSettlementFixture,
} from '../../fixtures/p5/index.js'
import {
  createTestApp,
  seedSecondLegalEntity,
  type SecondLegalEntity,
  type TestApp,
} from '../../support/app.js'

/**
 * `gates/p5/channel-schemas.spec.ts` — `gate.md:104` (§2.3):
 *
 *   > `settlement-halves-and-siblings.spec.ts` · `payment-file-excludes-held.spec.ts` ·
 *   > `payment-file-recall.spec.ts` · **`channel-schemas.spec.ts`** | one settlement, one
 *   > instruction; file query blind to held; recall → suspense + فروقات; **per-channel
 *   > required fields**
 *
 * Sources, line by line:
 *   · requirements.md:578 (I4) — «JPMC wallet rows: اورنج مني/زين كاش in the English-name
 *     column, phone in the IBAN column».
 *   · requirements.md:580 (I6) — «علاونة statement carries zero payment coordinates
 *     (141,220 JOD)».
 *   · spec.md:589 (§2.16) — «Per-channel required fields validated on write (I4 wallet rows,
 *     I6 علاونة with no coordinates against 141,220 JOD ⇒ instruction cannot be `normal`
 *     until complete; it is listed as *incomplete*, not silently paid).»
 *   · `channelDataSchemas` / `validateChannelData` (`packages/contracts/src/payroll/channels.ts`)
 *     — `wallet ⇒ {provider, phone}` with `phone = 07 + 8 digits`; `exchange_house ⇒
 *     {exchange_house, recipient_reference}`.
 *   · CONVENTIONS §4 / PD-178: a Zod refusal answers 422.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** The route case's control asserts `status !== 404` on today's
 *   unregistered route; the service case calls `createPaymentInstructionService()`, which
 *   throws `owedBy('PaymentInstructionService', 'P5-T13')`.
 * - **Reaches the writer.** The settlement and the instruction are the SUBJECT
 *   (`seedSettlementFixture`/`seedPaymentInstructionFixture` are permitted for channel-schema
 *   specs); the `incomplete` status and the 422 are the service's/route's outcome.
 * - **Golden not from the SUT.** The wallet `{provider, phone}` and exchange-house
 *   `{exchange_house, recipient_reference}` fields are spec.md:317-318 / channels.ts:43-53.
 * - **Negative control is reachable.** A real instruction is addressed by id, and the malformed
 *   `channel_data` is what must be refused — not a missing row.
 * - **Pins sourced.** gate.md:104; requirements.md:578,580; spec.md:317-318,589;
 *   channels.ts:43-53; 422 for a Zod refusal (CONVENTIONS §4, PD-178).
 * - **Tenancy probe.** `PUT /payments/{id}/channel-data` addresses the row by id: one call as
 *   `asStaffOf(second.legalEntityId)` against the first entity's instruction asserts 404.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-channels',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-gate-channels',
}

describe('gate p5 · channel-schemas: per-channel required fields, incomplete rather than paid', () => {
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

  async function instructionSubject(n: number): Promise<{ personId: string; instructionId: string }> {
    const person = await seedPersonFixture({ n, nameAr: 'عامل قناة' })
    const { id: settlementId } = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: [`GATE-CHANNEL-SLIP-${n}`],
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
    return { personId: person.id, instructionId: id }
  }

  it('a wallet whose phone field holds a NAME is refused 422 — the route today is unregistered', async () => {
    const { instructionId } = await instructionSubject(8601)
    const staff = await app.asStaff()
    const response = await staff.agent.put(`/api/payments/${instructionId}/channel-data`).send({
      channel: 'wallet',
      // I4: a name in the phone field (and a provider) — the exact misuse requirements.md:578 names.
      channel_data: { provider: 'orange_money', phone: 'اسم خطأ' },
    })

    // RED HERE: the route is not registered yet; the control asserts not-404 and today's real
    // answer (404) fails it.
    expect(
      response.status,
      'route not registered yet — red for the right reason until P5-T13 lands it',
    ).not.toBe(404)
    expect(response.status, `a Zod refusal is 422 — got ${response.status} (${response.text})`).toBe(422)
  })

  it('an exchange-house instruction with no recipient reference is incomplete, never normal', async () => {
    const { instructionId } = await instructionSubject(8602)

    // RED HERE: `PaymentInstructionService is not implemented yet — P5-T13 owes it`.
    const updated = await createPaymentInstructionService().setChannelData(
      instructionId,
      { channel: 'exchange_house', channel_data: { exchange_house: 'علاونة' } },
      CTX,
    )
    expect(
      updated.status,
      'I6 / spec.md:589 — no coordinates ⇒ incomplete, never silently paid',
    ).toBe('incomplete')
  })

  it('TENANCY — a first-entity instruction is 404 to a second-entity caller', async () => {
    const { instructionId } = await instructionSubject(8603)
    const body = {
      channel: 'wallet',
      channel_data: { provider: 'zain_cash', phone: '0790000001' },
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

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
 * Case I6 — `gate.md` §2.2 row `i6-alawneh-coordinates-required.spec.ts` (gate.md:80):
 *
 *   > an exchange-house instruction without a recipient reference is `incomplete`, never in a
 *   > file
 *
 * Sources, line by line:
 *   · requirements.md:580 (case I6) — «علاونة statement carries zero payment coordinates
 *     (141,220 JOD)».
 *   · spec.md:317-318 (§1.7) — `exchange_house ⇒ { exchange_house, recipient_reference }` —
 *     «today: nothing, vs 141,220 JOD».
 *   · spec.md:589 (§2.16) — «I6 علاونة with no coordinates against 141,220 JOD ⇒ instruction
 *     cannot be `normal` until complete; it is listed as *incomplete*, not silently paid».
 *   · spec.md:326-329 (§1.7) — an incomplete instruction is never in a file (the file query
 *     reads `normal` only).
 *
 * The arithmetic: 141,220 JOD went out with no coordinates (requirements.md:580) — the sum that
 * must never appear in a file.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPaymentInstructionService().setChannelData` throws
 *   `owedBy('PaymentInstructionService', 'P5-T13')`; the route control asserts `!== 404`.
 * - **Reaches the writer.** The settlement and instruction are the SUBJECT
 *   (`seedPaymentInstructionFixture` is permitted for channel-schema specs); the `incomplete`
 *   status and the file exclusion are T13's outcomes.
 * - **Golden not from the SUT.** `{exchange_house, recipient_reference}` is spec.md:317-318;
 *   141,220 is requirements.md:580.
 * - **Negative control is reachable.** The instruction is `normal` before the write, so the
 *   incomplete data is what makes it `incomplete`.
 * - **Pins sourced.** gate.md:80; requirements.md:580; spec.md:317-318,326-329,589;
 *   channels.ts:50-53; 422 for a Zod refusal (CONVENTIONS §4, PD-178).
 * - **Tenancy probe.** `PUT /payments/{id}/channel-data` addresses the row by id: one call as
 *   `asStaffOf(second.legalEntityId)` against the first entity's instruction asserts 404.
 */

const CTX: WriteContext = {
  actorId: 'p5-i6',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-i6-alawneh',
}

describe('I6 · علاونة coordinates required — incomplete, never in a file', () => {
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
    const person = await seedPersonFixture({ n, nameAr: 'عامل علاونة' })
    const { id: settlementId } = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: [`I6-SLIP-${n}`],
      gross: '1000.0000',
      deductions: '0.0000',
      net: '1000.0000',
      settled: true,
    })
    const { id } = await seedPaymentInstructionFixture({
      settlementId,
      personId: person.id,
      channel: 'exchange_house',
      channelData: { exchange_house: 'علاونة', recipient_reference: 'REF-OK' },
      status: 'normal',
    })
    return id
  }

  it('an exchange-house row with no recipient reference is incomplete, never normal', async () => {
    const instructionId = await instruction(9601)

    // RED HERE: `PaymentInstructionService is not implemented yet — P5-T13 owes it`.
    const updated = await createPaymentInstructionService().setChannelData(
      instructionId,
      { channel: 'exchange_house', channel_data: { exchange_house: 'علاونة' } },
      CTX,
    )
    expect(updated.status, 'I6 / spec.md:589 — no recipient reference ⇒ incomplete').toBe('incomplete')
  })

  it('the route refuses the coordinate-less body 422 — the route today is unregistered', async () => {
    const instructionId = await instruction(9602)
    const staff = await app.asStaff()
    const response = await staff.agent.put(`/api/payments/${instructionId}/channel-data`).send({
      channel: 'exchange_house',
      channel_data: { exchange_house: 'علاونة' },
    })

    expect(
      response.status,
      'route not registered yet — red for the right reason until P5-T13 lands it',
    ).not.toBe(404)
    expect(response.status, `a Zod refusal is 422 — got ${response.status} (${response.text})`).toBe(422)
  })

  it('TENANCY — a first-entity instruction is 404 to a second-entity caller', async () => {
    const instructionId = await instruction(9603)
    const body = {
      channel: 'exchange_house',
      channel_data: { exchange_house: 'علاونة', recipient_reference: 'REF-OK' },
    }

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

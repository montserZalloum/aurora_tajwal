import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { heldPaymentsResponseSchema, paymentScopesResponseSchema, paymentsResponseSchema } from '@tajwal/contracts'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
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
import { expectPagedList } from '../../support/paging.js'

/**
 * `gates/p5/payments-list.spec.ts` — P5-FIX-01.
 *
 * spec §4 named only `GET /payments/held`; P-10's channel tabs need the instruction
 * LIST (`app/test/pages/p10.spec.tsx:49-52`, PIN-NEEDED). This route serves
 * `GET /api/payments?scope=&channel=&status=` in the `{rows, total_row_count}` envelope
 * (PD-94). Permission `disbursement.instruction.read` (`matrix.ts:1753`).
 *
 * The route is declared BEFORE `GET /payments/held` in the controller; the last case
 * requests `/payments/held` and parses the body with `heldPaymentsResponseSchema` (whose
 * rows carry `suspense_balance`, which the general list row does not), proving the
 * literal route is not shadowed.
 *
 * ## §2.5 A — the checks this file answers
 * - **Reaches the writer.** The settlement + instruction are the SUBJECT
 *   (`seedSettlementFixture`/`seedPaymentInstructionFixture` are permitted here); the
 *   list rows and the count are the route's outcome.
 * - **Golden not from the SUT.** The amount is the settlement's `net_payable`; the count
 *   is the envelope's `total_row_count` (PD-94).
 * - **Tenancy probe.** A second-entity caller gets an EMPTY list (PD-191).
 * - **422 for an unknown key** (PD-178).
 */

describe('gate p5 · payments-list: GET /payments is scoped, filtered and counted (PD-94, PD-191)', () => {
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

  async function seedInstruction(options: {
    n: number
    channel: 'bank' | 'cash' | 'wallet' | 'exchange_house'
    periodRef?: string
    status?: 'normal' | 'موقف'
    heldReasonCodeId?: string
  }): Promise<{ id: string; personId: string; personNameAr: string }> {
    const person = await seedPersonFixture({ n: options.n })
    const { id: settlementId } = await seedSettlementFixture({
      personId: person.id,
      periodRef: options.periodRef ?? P5_PERIOD_MAY,
      payslipIds: [`GATE-LIST-SLIP-${options.n}`],
      gross: '568.3300',
      deductions: '0.0000',
      net: '568.3300',
      settled: true,
    })
    const { id } = await seedPaymentInstructionFixture({
      settlementId,
      personId: person.id,
      channel: options.channel,
      channelData:
        options.channel === 'cash'
          ? {}
          : {
              bank_id: 'GATE-BANK',
              iban: 'JO94CBJO0010000000000131000302',
              account_name: 'WORKER',
            },
      ...(options.status === undefined ? {} : { status: options.status }),
      ...(options.heldReasonCodeId === undefined
        ? {}
        : { heldReasonCodeId: options.heldReasonCodeId }),
    })
    return { id, personId: person.id, personNameAr: person.nameAr }
  }

  it('serves the seeded instruction in a {rows, total_row_count} envelope', async () => {
    const seeded = await seedInstruction({ n: 9101, channel: 'bank' })

    const { agent } = await app.asStaff()
    const response = await agent.get('/api/payments')
    expect(response.status, response.text).toBe(200)
    const envelope = paymentsResponseSchema.parse(response.body)
    expect(envelope.total_row_count).toBe(1)
    expect(envelope.rows[0]?.id).toBe(seeded.id)
    expect(envelope.rows[0]?.amount, 'the amount is the settlement net_payable (2 dp)').toBe('568.33')
    expect(envelope.rows[0]?.channel).toBe('bank')
    expect(envelope.rows[0]?.person_name_ar).toBe(seeded.personNameAr)
    expect(envelope.rows[0]?.settlement_period_ref).toBe(P5_PERIOD_MAY)
  })

  it('lists distinct settlement periods newest first and scopes them to the legal entity', async () => {
    await seedInstruction({ n: 9111, channel: 'bank', periodRef: '2026-04' })
    await seedInstruction({ n: 9112, channel: 'bank', periodRef: P5_PERIOD_MAY })

    const control = await app.asStaff()
    const response = await control.agent.get('/api/payments/scopes')
    expect(response.status, response.text).toBe(200)
    expect(paymentScopesResponseSchema.parse(response.body).scopes).toEqual([P5_PERIOD_MAY, '2026-04'])

    const { agent } = await app.asStaffOf(second.id)
    const otherEntity = await agent.get('/api/payments/scopes')
    expect(otherEntity.status, otherEntity.text).toBe(200)
    expect(paymentScopesResponseSchema.parse(otherEntity.body).scopes).toEqual([])
  })

  it('accepts canonical paging and keeps payment money/channel totals over the full set (CONVENTIONS §4)', async () => {
    await seedInstruction({ n: 9106, channel: 'bank' })
    await seedInstruction({ n: 9107, channel: 'cash' })
    await seedInstruction({ n: 9108, channel: 'bank' })

    const { agent } = await app.asStaff()
    await expectPagedList(agent, '/api/payments', {
      orderKey: 'id',
      totalsKeys: ['amount_total', 'by_channel'],
      limit: 1,
    })
  })

  it('filters by channel', async () => {
    await seedInstruction({ n: 9102, channel: 'bank' })
    await seedInstruction({ n: 9103, channel: 'cash' })

    const { agent } = await app.asStaff()
    const bank = await agent.get('/api/payments?channel=bank')
    expect(bank.status, bank.text).toBe(200)
    expect(paymentsResponseSchema.parse(bank.body).total_row_count).toBe(1)

    const cash = await agent.get('/api/payments?channel=cash')
    expect(cash.status, cash.text).toBe(200)
    const cashEnvelope = paymentsResponseSchema.parse(cash.body)
    expect(cashEnvelope.total_row_count).toBe(1)
    expect(cashEnvelope.rows[0]?.channel).toBe('cash')
  })

  it('refuses an unknown query key with 422 (PD-178)', async () => {
    const { agent } = await app.asStaff()
    const response = await agent.get('/api/payments?bogus=1')
    expect(response.status, response.text).toBe(422)
  })

  it('does not shadow GET /payments/held', async () => {
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'GATEHELDLIST' })
    const held = await seedInstruction({
      n: 9104,
      channel: 'bank',
      status: 'موقف',
      heldReasonCodeId: reasonCodeId,
    })

    const { agent } = await app.asStaff()
    const response = await agent.get('/api/payments/held')
    expect(response.status, response.text).toBe(200)
    const envelope = heldPaymentsResponseSchema.parse(response.body)
    expect(envelope.rows.some((row) => row.instruction.id === held.id)).toBe(true)
  })

  it('pages held payments in deterministic instruction order', async () => {
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'GATEHELDLISTPAGED' })
    await seedInstruction({ n: 9109, channel: 'bank', status: 'موقف', heldReasonCodeId: reasonCodeId })
    await seedInstruction({ n: 9110, channel: 'bank', status: 'موقف', heldReasonCodeId: reasonCodeId })
    const { agent } = await app.asStaff()
    await expectPagedList(agent, '/api/payments/held', {
      orderKey: 'instruction.id',
      totalsKeys: [],
      limit: 1,
    })
  })

  it('TENANCY — a second-entity caller sees an empty list, never the first entity’s rows', async () => {
    await seedInstruction({ n: 9105, channel: 'bank' })

    const control = await app.asStaff()
    const controlResponse = await control.agent.get('/api/payments')
    expect(paymentsResponseSchema.parse(controlResponse.body).total_row_count).toBe(1)

    const { agent } = await app.asStaffOf(second.id)
    const response = await agent.get('/api/payments')
    expect(response.status, 'never 403 (PD-191)').not.toBe(403)
    expect(response.status, response.text).toBe(200)
    const envelope = paymentsResponseSchema.parse(response.body)
    expect(envelope.rows, 'a second entity sees no first-entity instruction').toHaveLength(0)
    expect(envelope.total_row_count).toBe(0)
  })
})

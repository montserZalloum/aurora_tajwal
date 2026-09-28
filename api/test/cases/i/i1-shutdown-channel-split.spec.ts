import { describe, expect, it } from 'vitest'
import { PAYMENT_CHANNELS, PAYMENT_INSTRUCTION_STATUSES } from '@tajwal/contracts'
import { createPaymentFileService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { P5_PERIOD_MAY, seedPaymentInstructionFixture, seedSettlementFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case I1 — `gate.md` §2.2 row `i1-shutdown-channel-split.spec.ts` (gate.md:75):
 *
 *   > علاونة 346 / نقدي 105 / على راتبه 4 / موقف 1 representable with channel ≠ status
 *
 * Sources, line by line:
 *   · requirements.md:575 (case I1) — «Shutdown channel split: علاونة 346 / نقدي 105 /
 *     على راتبه 4 / موقف 1».
 *   · spec.md:302-311 (§1.7) — `channel ∈ {bank, cash, exchange_house_علاونة, wallet_محفظة}` and
 *     `status ∈ {normal, موقف, موقف_للمخالصة, تمت_المخالصة, transferred_على_راتبه}` are SEPARATE
 *     fields; FR-PAY-17: «today one column holds 12 bank spellings alongside both statuses».
 *   · spec.md:589 (§2.16) — «Channel and status are separate columns».
 *   · PD-357 (`packages/contracts/src/payroll/enums.ts:230-256`) — ASCII channels, Arabic
 *     statuses.
 *
 * The 346 / 105 / 4 / 1 counts are requirements.md:575; they are NOT representable in a
 * lightweight fixture (456 shutdown rows would be a heavy fixture, PD-147), so this spec proves
 * the VOCABULARY on a 4-row fixture, one instruction per channel ⇒ one per status, and the
 * scale counts stay cited in this header.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPaymentFileService().generate` throws
 *   `owedBy('PaymentFileService', 'P5-T13')`.
 * - **Reaches the writer.** The four instructions are the SUBJECT (`seedPaymentInstructionFixture`
 *   is permitted for channel specs); the contracts' enums and the migration CHECK are the
 *   authority for the vocabulary, and the file is the service's outcome.
 * - **Golden not from the SUT.** The four channels/statuses are spec.md:302-311 / PD-357; the
 *   scale split is requirements.md:575.
 * - **Negative control is reachable.** A `موقف` row exists beside three normal-shaped rows with
 *   the same column set, so a schema that merged channel and status could not hold them.
 * - **Pins sourced.** gate.md:75; requirements.md:575; spec.md:302-311,589; enums.ts:230-256.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-i1',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-i1-shutdown-channels',
}

describe('I1 · shutdown channel split — channel and status are separate fields', () => {
  it('one instruction per channel, one per status, yet the four rows share one column set', async () => {
    expect(PAYMENT_CHANNELS, 'the contract carries all four channels (PD-357)').toHaveLength(4)
    expect(PAYMENT_INSTRUCTION_STATUSES).toEqual(
      expect.arrayContaining(['normal', 'موقف', 'موقف_للمخالصة', 'transferred_على_راتبه']),
    )

    const heldReasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'I1HELD' })
    const combos = [
      { channel: 'exchange_house', status: 'normal' },
      { channel: 'cash', status: 'موقف_للمخالصة' },
      { channel: 'wallet', status: 'transferred_على_راتبه' },
      { channel: 'bank', status: 'موقف' },
    ] as const
    const channelData = {
      exchange_house: { exchange_house: 'علاونة', recipient_reference: 'REF-1' },
      cash: { voucher_no: 'V-1', cashier_id: 'CASHIER-1', signature_key: 'sig' },
      wallet: { provider: 'orange_money', phone: '0790000000' },
      bank: { bank_id: 'BANK-1', iban: 'JO94CBJO0010000000000131000302', account_name: 'WORKER' },
    }

    for (const [index, combo] of combos.entries()) {
      const person = await seedPersonFixture({ n: 9101 + index, nameAr: `عامل إغلاق ${index + 1}` })
      const { id: settlementId } = await seedSettlementFixture({
        personId: person.id,
        periodRef: P5_PERIOD_MAY,
        payslipIds: [`I1-SLIP-${index + 1}`],
        gross: '100.0000',
        deductions: '0.0000',
        net: '100.0000',
        settled: true,
      })
      await seedPaymentInstructionFixture({
        settlementId,
        personId: person.id,
        channel: combo.channel,
        channelData: channelData[combo.channel],
        status: combo.status,
        ...(combo.status === 'موقف' ? { heldReasonCodeId } : {}),
      })
    }

    const { rows } = await ownerPool().query<{ channels: string; statuses: string }>(
      `SELECT count(DISTINCT channel)::text AS channels, count(DISTINCT status)::text AS statuses
         FROM payment_instruction`,
    )
    expect(rows[0]?.channels, 'four distinct channel values').toBe('4')
    expect(rows[0]?.statuses, 'four distinct status values, independent of the channel column').toBe('4')

    // RED HERE: `PaymentFileService is not implemented yet — P5-T13 owes it`.
    // The scope is the settlements' OWN month, not an arbitrary label: `generate()` is
    // scoped to `settlement.period_ref` (the same predicate the P-10 list uses), so a file
    // cannot reach across months.
    const file = await createPaymentFileService().generate({ scope: P5_PERIOD_MAY, channel: 'exchange_house' }, CTX)
    expect(file.instruction_count, 'the علاونة file holds only the exchange-house instructions').toBe(1)
  })
})

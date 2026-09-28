import { describe, expect, it } from 'vitest'
import { createPaymentFileService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { P5_PERIOD_MAY, seedPaymentInstructionFixture, seedSettlementFixture } from '../../fixtures/p5/index.js'

/**
 * `E2E-R02-015` — QA Run 02 D410: P-10 recorded a `generated` bank file with
 * `instruction_count = 0`, total `0.00` (later voided). `generate()` read `normalInstructions`
 * without ever checking the result was non-empty.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Before the fix, `generate()` inserted the zero-row
 *   `payment_file` and returned 201; the spec asserts the 409 that must happen instead.
 * - **Reaches the writer.** `createPaymentFileService().generate` is the SUBJECT for both
 *   cases; the CONTROL seeds one real, unfiled, `normal` instruction (`seedSettlementFixture`/
 *   `seedPaymentInstructionFixture` — permitted for file specs, `payment-file-excludes-held
 *   .spec.ts`'s own convention) so the same call is proven to succeed when something IS
 *   eligible — the 409 is a real gate, not a routing accident.
 * - **Pins sourced.** 0510 (`payment_file.instruction_count >= 0` never forbade zero — the
 *   service must); QA Run 02 D410 (E2E-R02-015).
 */

const CTX: WriteContext & { legalEntityId?: string } = {
  actorId: 'p5-empty-file-refused',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-empty-file-refused',
}

describe('p5 gate · E2E-R02-015 — a payment file is never generated empty', () => {
  it('refuses 409 for a scope/channel with zero eligible instructions', async () => {
    await expect(
      createPaymentFileService().generate({ channel: 'bank', scope: '2019-01' }, CTX),
    ).rejects.toMatchObject({
      status: 409,
      messageAr: expect.stringContaining('لا تعليمات مؤهلة'),
    })
  })

  it('CONTROL — the same call succeeds once a normal, unfiled instruction exists for the scope', async () => {
    const person = await seedPersonFixture({ n: 9401, nameAr: 'زبون تحكم إفراغ الملف' })
    const { id: settlementId } = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['GATE-EMPTY-FILE-CONTROL-SLIP'],
      gross: '400.0000',
      deductions: '0.0000',
      net: '400.0000',
      settled: true,
    })
    await seedPaymentInstructionFixture({
      settlementId,
      personId: person.id,
      channel: 'bank',
      channelData: { bank_id: 'GATE-BANK', iban: 'JO94CBJO0010000000000131000302', account_name: 'WORKER' },
      status: 'normal',
    })

    const file = await createPaymentFileService().generate({ channel: 'bank', scope: P5_PERIOD_MAY }, CTX)
    expect(file.instruction_count).toBe(1)
    expect(file.total).toBe('400.00')
  })
})

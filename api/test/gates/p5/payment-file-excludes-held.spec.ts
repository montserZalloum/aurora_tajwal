import { describe, expect, it } from 'vitest'
import { createPaymentFileService } from '../../../src/money/disbursement/index.js'
import { scopeFor } from '../../../src/money/disbursement/support.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { P5_PERIOD_MAY, seedPaymentInstructionFixture, seedSettlementFixture } from '../../fixtures/p5/index.js'

/**
 * `gates/p5/payment-file-excludes-held.spec.ts` — `gate.md:104` (§2.3):
 *
 *   > `settlement-halves-and-siblings.spec.ts` · **`payment-file-excludes-held.spec.ts`** ·
 *   > `payment-file-recall.spec.ts` · `channel-schemas.spec.ts` | one settlement, one
 *   > instruction; **file query blind to held**; recall → suspense + فروقات; per-channel
 *   > required fields
 *
 * Sources, line by line:
 *   · spec.md:326-329 (§1.7 PLAN) — «the file query reads `payment_instruction WHERE status =
 *     'normal'` ONLY — a held instruction cannot be in a file by construction».
 *   · spec.md:590-591 (§2.16) — a «موقف» net is EXCLUDED from every payment file by the file's
 *     own query; `generate` records `instruction_count` and `total` with a row count (INV-9).
 *   · `payment_instruction_filed_is_normal` (0510:154-156) — the CHECK that makes filing a held
 *     instruction impossible.
 *   · requirements.md:577 (I3) — ««موقف» … net 568.33 computed, tagged — but sits inside totals
 *     today; nothing stops it».
 *
 * The arithmetic: the one normal bank instruction is its settlement's `net_payable`, 568.33
 * (requirements.md:577); the held instruction (a second person, same channel — the settlement's
 * UNIQUE key forbids two instructions on one settlement, 0510:147) must be excluded, so
 * `instruction_count = 1` and `total = 568.33`, never 2 / 668.33.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPaymentFileService().generate` throws
 *   `owedBy('PaymentFileService', 'P5-T13')`.
 * - **Reaches the writer.** The two settlements and their instructions are the SUBJECT
 *   (`seedSettlementFixture` / `seedPaymentInstructionFixture` are permitted for file specs);
 *   the file's `instruction_count`/`total` are T13's outcome.
 * - **Golden not from the SUT.** 568.33 is requirements.md:577; «normal only» is spec.md:326-329.
 * - **Negative control is reachable.** A held instruction EXISTS in the same channel, so the
 *   only thing keeping it out of the file is the query.
 * - **Pins sourced.** gate.md:104; spec.md:326-329,590-591; 0510:147,154-156; requirements.md:577.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-file-excludes-held',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-gate-file-excludes-held',
}

describe('gate p5 · payment-file-excludes-held: the file query is blind to موقف', () => {
  it('a file over a scope holding one normal and one موقف instruction counts only the normal one', async () => {
    const normal = await seedPersonFixture({ n: 8401, nameAr: 'عمر ابو هويدي' })
    const held = await seedPersonFixture({ n: 8402, nameAr: 'موقوف آخر' })
    const { id: normalSettlement } = await seedSettlementFixture({
      personId: normal.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['GATE-HELD-SLIP-NORMAL'],
      gross: '568.3300',
      deductions: '0.0000',
      net: '568.3300',
      settled: true,
    })
    const { id: heldSettlement } = await seedSettlementFixture({
      personId: held.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['GATE-HELD-SLIP-HELD'],
      gross: '100.0000',
      deductions: '0.0000',
      net: '100.0000',
      settled: true,
    })
    const heldReasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'GATEHELD' })
    await seedPaymentInstructionFixture({
      settlementId: normalSettlement,
      personId: normal.id,
      channel: 'bank',
      channelData: { bank_id: 'GATE-BANK', iban: 'JO94CBJO0010000000000131000302', account_name: 'WORKER' },
      status: 'normal',
    })
    await seedPaymentInstructionFixture({
      settlementId: heldSettlement,
      personId: held.id,
      channel: 'bank',
      channelData: { bank_id: 'GATE-BANK', iban: 'JO94CBJO0010000000000131000302', account_name: 'HELD WORKER' },
      status: 'موقف',
      heldReasonCodeId,
    })

    // RED HERE: `PaymentFileService is not implemented yet — P5-T13 owes it`.
    const file = await createPaymentFileService().generate({ scope: P5_PERIOD_MAY, channel: 'bank' }, CTX)

    expect(file.instruction_count, 'the held instruction is invisible to the file (INV-13)').toBe(1)
    expect(file.total, 'requirements.md:577 — 568.33, never 668.33').toBe('568.33')
    const exported = await createPaymentFileService().export(file.id, scopeFor(CTX))
    expect(exported.originalFilename).toBe(`payment-file-${file.id}.csv`)
  })
})

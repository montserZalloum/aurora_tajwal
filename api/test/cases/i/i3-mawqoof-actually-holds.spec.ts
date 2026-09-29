import { describe, expect, it } from 'vitest'
import { createPaymentFileService, createPaymentInstructionService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import { P5_PERIOD_MAY, seedPaymentFileFixture, seedPaymentInstructionFixture, seedSettlementFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case I3 — `gate.md` §2.2 row `i3-mawqoof-actually-holds.spec.ts` (gate.md:77):
 *
 *   > عمر ابو هويدي 568.33 computed, held, in suspense, **out** of the file
 *
 * Sources, line by line:
 *   · requirements.md:577 (case I3) — ««موقف» (عمر ابو هويدي): net 568.33 computed, tagged —
 *     but sits inside totals today; nothing stops it».
 *   · spec.md:590 (§2.16) — «`hold(instruction, reason)` ⇒ status `موقف`, a `suspense_balance`
 *     row, excluded from every payment file **by the file's own query** (I3: 568.33 sits inside
 *     totals today)».
 *   · spec.md:326-329 (§1.7) — the file query reads `status = 'normal'` ONLY.
 *
 * The arithmetic: the computed net is 568.33 (requirements.md:577); the suspense row's amount is
 * the same 568.33; the file over the same scope holds zero instructions and total 0.00.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPaymentInstructionService().hold` throws
 *   `owedBy('PaymentInstructionService', 'P5-T13')` (and so would `generate`).
 * - **Reaches the writer.** The settlement and its normal instruction are the SUBJECT
 *   (`seedSettlementFixture` / `seedPaymentInstructionFixture` are permitted for hold specs);
 *   the موقف status, the suspense row and the file's exclusion are T13's outcomes.
 * - **Golden not from the SUT.** 568.33 is requirements.md:577.
 * - **Negative control is reachable.** The instruction is `normal` before the hold, so the file
 *   would include it — the hold is the only thing that keeps it out.
 * - **Pins sourced.** gate.md:77; requirements.md:577; spec.md:326-329,590.
 * - **Tenancy probe: N/A.** In-process service, no route.
 */

const CTX: WriteContext = {
  actorId: 'p5-i3',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-i3-mawqoof',
}

describe('I3 · موقف actually holds the funds — 568.33 held, in suspense, out of the file', () => {
  it('refuses a zero-net instruction with a named Arabic business error before creating suspense (BD-B12, PD-591)', async () => {
    const person = await seedPersonFixture({ n: 9303, nameAr: 'عامل بصافي صفري' })
    const { id: settlementId } = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['I3-ZERO-SLIP'],
      gross: '0.0000',
      deductions: '0.0000',
      net: '0.0000',
      settled: true,
    })
    const { id: instructionId } = await seedPaymentInstructionFixture({
      settlementId,
      personId: person.id,
      channel: 'bank',
      channelData: { bank_id: 'I3-ZERO-BANK', iban: 'JO94CBJO0010000000000131000302', account_name: 'WORKER' },
      status: 'normal',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'I3ZERO' })

    await expect(
      createPaymentInstructionService().hold(instructionId, { reason_code_id: reasonCodeId }, CTX),
    ).rejects.toMatchObject({
      code: 'ZeroAmountInstruction',
      status: 409,
      messageAr: expect.stringContaining('صافي'),
    })
    const { rows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM suspense_balance WHERE source = 'hold' AND source_ref = $1`,
      [instructionId],
    )
    expect(rows[0]?.count).toBe('0')
  })

  it('holding a normal instruction flips it to موقف, opens a suspense row, and removes it from the file', async () => {
    const person = await seedPersonFixture({ n: 9301, nameAr: 'عمر ابو هويدي' })
    const { id: settlementId } = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['I3-SLIP'],
      gross: '568.3300',
      deductions: '0.0000',
      net: '568.3300',
      settled: true,
    })
    const { id: instructionId } = await seedPaymentInstructionFixture({
      settlementId,
      personId: person.id,
      channel: 'bank',
      channelData: { bank_id: 'I3-BANK', iban: 'JO94CBJO0010000000000131000302', account_name: 'WORKER' },
      status: 'normal',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'I3HOLD' })

    // RED HERE: `PaymentInstructionService is not implemented yet — P5-T13 owes it`.
    const held = await createPaymentInstructionService().hold(instructionId, { reason_code_id: reasonCodeId }, CTX)
    expect(held.status).toBe('موقف')

    const { rows: instructionAudit } = await ownerPool().query<{ reason_code_id: string | null }>(
      `SELECT reason_code_id FROM audit_event
        WHERE entity_type = 'payment_instruction' AND entity_id = $1 AND action = 'update'
        ORDER BY at DESC, id DESC LIMIT 1`,
      [instructionId],
    )
    expect(instructionAudit[0]?.reason_code_id, 'the instruction audit dropped its held reason code').toBe(reasonCodeId)

    const { rows: suspense } = await ownerPool().query<{ amount: string; source: string }>(
      `SELECT amount, source FROM suspense_balance WHERE id = $1`,
      [held.suspense_balance_id],
    )
    expect(suspense[0]?.amount, 'requirements.md:577 — 568.33 parked, visible').toBe('568.33')
    expect(suspense[0]?.source).toBe('hold')

    // RED HERE: `PaymentFileService is not implemented yet — P5-T13 owes it`.
    // E2E-R02-015: موقف is excluded from the file's OWN query (spec.md:590, unchanged) —
    // but with the held row the ONLY instruction in scope, nothing is left to file, so
    // generation itself now refuses rather than minting an empty file (the same 409 a
    // scope with no instructions at all gets).
    await expect(
      createPaymentFileService().generate({ scope: P5_PERIOD_MAY, channel: 'bank' }, CTX),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('carries the recall code into the payment-file audit row', async () => {
    const person = await seedPersonFixture({ n: 9302, nameAr: 'عامل استدعاء اختبار' })
    const { id: settlementId } = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['I3-RECALL-SLIP'],
      gross: '568.3300',
      deductions: '0.0000',
      net: '568.3300',
      settled: true,
    })
    const { id: instructionId } = await seedPaymentInstructionFixture({
      settlementId,
      personId: person.id,
      channel: 'bank',
      channelData: { bank_id: 'I3-RECALL-BANK', iban: 'JO94CBJO0010000000000131000302', account_name: 'WORKER' },
      status: 'normal',
    })
    const file = await seedPaymentFileFixture({
      channel: 'bank',
      scopeRef: P5_PERIOD_MAY,
      instructionIds: [instructionId],
      status: 'transmitted',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'I3RECALL' })

    const recalled = await createPaymentFileService().recall(file.id, { reason_code_id: reasonCodeId }, CTX)
    expect(recalled.file.recall_reason_code_id).toBe(reasonCodeId)

    const { rows: fileAudit } = await ownerPool().query<{ reason_code_id: string | null }>(
      `SELECT reason_code_id FROM audit_event
        WHERE entity_type = 'payment_file' AND entity_id = $1 AND action = 'update'
        ORDER BY at DESC, id DESC LIMIT 1`,
      [file.id],
    )
    expect(fileAudit[0]?.reason_code_id, 'the payment-file audit dropped its recall reason code').toBe(reasonCodeId)
  })
})

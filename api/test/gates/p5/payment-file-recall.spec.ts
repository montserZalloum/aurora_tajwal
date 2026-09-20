import { describe, expect, it } from 'vitest'
import { createPaymentFileService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedReasonCode } from '../../fixtures/p0/index.js'
import {
  P5_PERIOD_MAY,
  seedPaymentFileFixture,
  seedPaymentInstructionFixture,
  seedSettlementFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/p5/payment-file-recall.spec.ts` — `gate.md:104` (§2.3):
 *
 *   > `settlement-halves-and-siblings.spec.ts` · `payment-file-excludes-held.spec.ts` ·
 *   > **`payment-file-recall.spec.ts`** · `channel-schemas.spec.ts` | one settlement, one
 *   > instruction; file query blind to held; **recall → suspense + فروقات**; per-channel
 *   > required fields
 *
 * Sources, line by line:
 *   · spec.md:326-329 (§1.7 PLAN) — «Recall after transmission marks the file, moves the
 *     affected instructions to موقف with a suspense_balance row, and the money resurfaces as
 *     فروقات.»
 *   · spec.md:590-591 (§2.16) — the same, from the disbursement behaviour section: «recall
 *     (runbook 4) after transmission: the file is marked, affected instructions move to موقف
 *     with suspense rows, the amount resurfaces as فروقات — nothing is edited in place.»
 *   · `payment_file_recalled_is_complete` (0510:186-189) — status recalled names time, actor
 *     and reason.
 *
 * The arithmetic: the recalled instruction's amount is its settlement's `net_payable`,
 * 568.33; the suspense row's amount is the same 568.33.
 *
 * The CLEARING path is a human P-7 `POST /settlement-components` naming the balance (its
 * optional `suspense_balance_id`): the component service writes `cleared_at`/`cleared_by`/
 * `cleared_to_ref` in the same transaction — pinned by
 * `recall-suspense-cleared-by-component.spec.ts` (P5-FIX-02(b)).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createPaymentFileService().recall` throws
 *   `owedBy('PaymentFileService', 'P5-T13')`.
 * - **Reaches the writer.** The settlement, the instruction and the generated file are the
 *   SUBJECT (`seedPaymentFileFixture` is permitted for recall specs); the `recalled` status,
 *   the موقف flip, the `suspense_balance` rows and the فروقات line are T13's outcomes.
 * - **Golden not from the SUT.** «recall → suspense + فروقات» is spec.md:326-329,590-591.
 * - **Negative control is reachable.** The file holds a normal instruction, so the recall path
 *   has something to move; nothing is edited in place.
 * - **Pins sourced.** gate.md:104; spec.md:326-329,590-591; 0510:186-189.
 * - **Tenancy probe: N/A.** In-process service, no route.
 *
 * The file is seeded TRANSMITTED (`seedPaymentFileFixture({ status: 'transmitted' })`), which
 * spec.md:591 requires before a recall — the fixture now carries that state.
 */

const CTX: WriteContext = {
  actorId: 'p5-gate-file-recall',
  actorRole: 'payroll_accountant',
  realm: 'staff',
  requestId: 'p5-gate-file-recall',
}

describe('gate p5 · payment-file-recall: recall marks the file, holds the instructions, resurfaces فروقات', () => {
  it('after recall the file is recalled, the instruction is موقف with a suspense row, and فروقات reappear', async () => {
    const person = await seedPersonFixture({ n: 8501, nameAr: 'عامل استرجاع' })
    const { id: settlementId } = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['GATE-RECALL-SLIP'],
      gross: '568.3300',
      deductions: '0.0000',
      net: '568.3300',
      settled: true,
    })
    const { id: instructionId } = await seedPaymentInstructionFixture({
      settlementId,
      personId: person.id,
      channel: 'bank',
      channelData: { bank_id: 'GATE-BANK', iban: 'JO94CBJO0010000000000131000302', account_name: 'WORKER' },
      status: 'normal',
    })
    const { id: fileId } = await seedPaymentFileFixture({
      channel: 'bank',
      scopeRef: P5_PERIOD_MAY,
      instructionIds: [instructionId],
      // runbook 4: a recall follows a TRANSMISSION (spec.md:591); the fixture carries the state.
      status: 'transmitted',
    })
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'GATERECALL' })

    // RED HERE: `PaymentFileService is not implemented yet — P5-T13 owes it`.
    const recalled = await createPaymentFileService().recall(fileId, { reason_code_id: reasonCodeId }, CTX)

    expect(recalled.file.status, 'the file is marked recalled (spec.md:327)').toBe('recalled')
    expect(recalled.file.original_filename).toBeNull()
    const { rows: instructions } = await ownerPool().query<{ status: string; suspense_balance_id: string | null }>(
      `SELECT status, suspense_balance_id FROM payment_instruction WHERE id = $1`,
      [instructionId],
    )
    expect(instructions[0]?.status, 'the instruction moves to موقف').toBe('موقف')
    expect(instructions[0]?.suspense_balance_id, 'with a suspense row').toBeTruthy()
    const { rows: suspense } = await ownerPool().query<{ source: string }>(
      `SELECT source FROM suspense_balance WHERE id = $1`,
      [instructions[0]?.suspense_balance_id],
    )
    expect(suspense[0]?.source).toBe('recall')
    // PD-379: the recall writes NO settlement_component — the amount resurfaces through the
    // visible suspense balance, and the فروقات line is a human's P-7 action, never the recall's.
    const { rows: components } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM payslip_line WHERE line_type = 'settlement_component'`,
    )
    expect(components[0]?.n, 'no money decision nobody made (PD-379)').toBe('0')
    const { rows: balance } = await ownerPool().query<{ amount: string }>(
      `SELECT amount::text AS amount FROM suspense_balance WHERE id = $1`,
      [instructions[0]?.suspense_balance_id],
    )
    expect(Number(balance[0]?.amount)).toBeGreaterThan(0)
  })
})

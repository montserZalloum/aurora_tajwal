import { describe, expect, it } from 'vitest'
import type { WriteContext } from '../../src/platform/db/repository.js'
import {
  createPaymentFileService,
  createPaymentInstructionService,
} from '../../src/money/disbursement/index.js'
import { appRolePool, ownerPool } from '../setup.js'
import { seedReasonCode, seedUser } from '../fixtures/p0/index.js'
import { seedPersonFixture } from '../fixtures/p1/index.js'
import {
  P5_PERIOD_MAY,
  seedPaymentInstructionFixture,
  seedSettlementFixture,
} from '../fixtures/p5/index.js'

/**
 * PRD-INV-13. `gate.md` §2.1 row 6:
 *
 *   > an instruction with status `موقف` is invisible to the payment-file query;
 *   > inserting it into a file is impossible; its amount sits in `suspense_balance`
 *
 * ## §2.5 A — the checks this file answers
 *
 * - **Red for the right reason.** `createPaymentFileService()` and
 *   `createPaymentInstructionService()` both throw `owedBy(…, 'P5-T13')` — the file
 *   query and the hold that parks the money do not exist yet. The CHECK half is GREEN
 *   today (migration 0510's `payment_instruction_filed_is_normal`).
 * - **Reaches the writer.** The file's `instruction_count` and the `suspense_balance`
 *   row are T13's outputs; the fixture seeds only the settlements and the two
 *   instructions (subject). The CHECK case ATTEMPTS the forbidden UPDATE.
 * - **Golden not from the SUT.** No money arithmetic; the count 1 is the schema's own
 *   «normal only» predicate (`0510:157-158`), and the `موقف` value is
 *   `PAYMENT_INSTRUCTION_STATUSES`' own (`enums.ts:248-256`).
 * - **Negative control is reachable.** BOTH instructions exist over two settled
 *   settlements — one `normal`, one `موقف` — so «count 1» can fail if the file query
 *   ever widens.
 * - **Pins sourced.** `payment_instruction_filed_is_normal` and `23514`: `0510:157`;
 *   the «موقف» status names who/why: `0510:153-155`; suspense: `0510` header and
 *   spec §2.16 (`spec.md:590`), FR-PAY-17(b) (`requirements.md:227`).
 * - **Tenancy probe: N/A.** Service + schema only.
 */

const CTX: WriteContext = {
  actorId: 'p5-inv13',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-inv13-held',
}

async function seedTwoSettledPersons(): Promise<{ normalId: string; heldId: string }> {
  const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'INV13HOLD' })
  const normalPerson = await seedPersonFixture({ n: 8613, nameAr: 'شخص عادي' })
  const heldPerson = await seedPersonFixture({ n: 8614, nameAr: 'شخص موقوف' })

  const normalSettlement = await seedSettlementFixture({
    personId: normalPerson.id,
    periodRef: P5_PERIOD_MAY,
    payslipIds: ['P5-INV13-NORMAL'],
    gross: '600.0000',
    deductions: '0.0000',
    net: '600.0000',
    settled: true,
  })
  // The SAME period as the normal one on purpose: `generate()` is scoped to
  // `settlement.period_ref`, so putting the held row in another month would exclude it by
  // the calendar and hide the STATUS predicate this invariant is about. The fixture mints
  // its ids from a process-wide sequence, so two cash instructions in one month get two ids.
  const heldSettlement = await seedSettlementFixture({
    personId: heldPerson.id,
    periodRef: P5_PERIOD_MAY,
    payslipIds: ['P5-INV13-HELD'],
    gross: '568.3300',
    deductions: '0.0000',
    net: '568.3300',
    settled: true,
  })

  const normal = await seedPaymentInstructionFixture({
    settlementId: normalSettlement.id,
    personId: normalPerson.id,
    channel: 'cash',
    channelData: { voucher_no: 'INV13-NORMAL' },
    status: 'normal',
  })
  const held = await seedPaymentInstructionFixture({
    settlementId: heldSettlement.id,
    personId: heldPerson.id,
    channel: 'cash',
    channelData: { voucher_no: 'INV13-HELD' },
    status: 'موقف',
    heldReasonCodeId: reasonCodeId,
  })
  return { normalId: normal.id, heldId: held.id }
}

describe('INV-13 · a held instruction is invisible to the payment file and cannot be filed', () => {
  it('counts only the normal instruction in the file (RED: P5-T13 owes the file query)', async () => {
    await seedTwoSettledPersons()

    // RED HERE: `createPaymentFileService()` throws
    // `PaymentFileService is not implemented yet — P5-T13 owes it`.
    const files = createPaymentFileService()
    const file = await files.generate({ scope: P5_PERIOD_MAY, channel: 'cash' }, CTX)
    expect(file.instruction_count, 'a موقف is excluded by the query, not by a filter downstream').toBe(1)
  })

  it('parks a held instruction in suspense_balance through hold() (RED: P5-T13 owes the hold)', async () => {
    const { heldId } = await seedTwoSettledPersons()
    const reasonCodeId = await seedReasonCode({ domain: 'payroll', code: 'INV13HOLD2' })

    // RED HERE: `createPaymentInstructionService()` throws
    // `PaymentInstructionService is not implemented yet — P5-T13 owes it`.
    const instructions = createPaymentInstructionService()
    await instructions.hold(heldId, { reason_code_id: reasonCodeId }, CTX)

    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM suspense_balance WHERE source = 'hold'`,
    )
    expect(rows[0]?.n, 'the held amount sits in a visible suspense balance (FR-PAY-17b)').toBe('1')
  })

  it('refuses to file a موقف instruction (green schema anchor)', async () => {
    const { heldId } = await seedTwoSettledPersons()
    // A real file is the negative control's reachability: without it the FK reports
    // first and the CHECK under test never speaks. Seeded raw because
    // `seedPaymentFileFixture` is documented as SUBJECT for the recall specs only.
    const generator = (await seedUser({ id: 'INV13-FILEGEN', login: 'inv13-filegen' })).id
    await ownerPool().query(
      `INSERT INTO payment_file
         (id, channel, scope_ref, generated_by, storage_key, instruction_count, total, status, sha256)
       VALUES ('PF-INV13', 'cash', 'INV13-SCOPE', $1, 'fixtures/p5/inv13', 0, 0.00, 'generated', 'inv13-sha')`,
      [generator],
    )

    const { rows: held } = await ownerPool().query<{ status: string }>(
      'SELECT status FROM payment_instruction WHERE id = $1',
      [heldId],
    )
    expect(held[0]?.status, 'the subject really is موقف').toBe('موقف')

    const pool = appRolePool()
    try {
      await expect(
        pool.query(
          `UPDATE payment_instruction SET payment_file_id = 'PF-INV13' WHERE id = $1`,
          [heldId],
        ),
        'a held instruction cannot be in a file by construction (0510:157-158)',
      ).rejects.toMatchObject({ code: '23514', constraint: 'payment_instruction_filed_is_normal' })
    } finally {
      await pool.end()
    }
  })
})

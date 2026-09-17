import { describe, expect, it } from 'vitest'
import { createSettlementService } from '../../../src/money/disbursement/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { seedDisbursementFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { P5_PERIOD_JULY, P5_PERIOD_MAY, seedSettlementFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Case I7 — `gate.md` §2.2 row `i7-whole-site-channel-flip.spec.ts` (gate.md:81):
 *
 *   > effective-dated channel change per person; May cash → July bank
 *
 * Sources, line by line:
 *   · requirements.md:581 (case I7) — «Whole-site channel flip May (all cash) → July (all
 *     bank) at Cementra Other».
 *   · spec.md:592 (§2.16) — «I7 (whole-site channel flip) is a data change on `person` channel
 *     coordinates, effective-dated.»
 *   · `person_disbursement_profile` (0104_person_adjacent.sql:27-47) — DATED, with the
 *     `person_disbursement_profile_no_overlap` EXCLUDE; a channel change is a successor, never
 *     an edit.
 *   · `platform/time.ts` / CONVENTIONS §3 — the business date is Asia/Amman; the profile is read
 *     as of the period.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createSettlementService().settle` throws
 *   `owedBy('SettlementService', 'P5-T13')`.
 * - **Reaches the writer.** The two effective-dated profiles (`seedDisbursementFixture`,
 *   fixtures/p1 — a DATED successor, the profile change is the SUBJECT) and the two monthly
 *   settlements are the subject; the instruction's `channel` per period is T13's outcome.
 * - **Golden not from the SUT.** «May cash → July bank» is requirements.md:581 / spec.md:592.
 * - **Negative control is reachable.** The two profiles are effective-dated and non-overlapping;
 *   a reader that ignores the date would read one channel for both months.
 * - **Pins sourced.** gate.md:81; requirements.md:581; spec.md:592; 0104:27-47; PD-375.
 * - **Tenancy probe: N/A.** In-process service, no route.
 *
 * PD-375 (ruling): the instruction's channel and coordinates come from
 * `person_disbursement_profile` as of the settlement's period END and are copied by T13 at
 * `PaymentInstructionService.create()` (which `settle()` calls). No missing helper:
 * `seedDisbursementFixture` (fixtures/p1/index.ts:1030) seeds the dated profile directly.
 */

const CTX: WriteContext = {
  actorId: 'p5-i7',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'p5-i7-channel-flip',
}

describe('I7 · whole-site channel flip — May cash → July bank, read as of the period', () => {
  it('the instruction for each month carries the profile effective on that month', async () => {
    const person = await seedPersonFixture({ n: 9701, nameAr: 'عامل تحويل القناة' })
    await seedDisbursementFixture({
      n: 1,
      personId: person.id,
      channel: 'cash',
      validFrom: '2026-05-01',
      validTo: '2026-06-30',
    })
    await seedDisbursementFixture({
      n: 2,
      personId: person.id,
      channel: 'bank',
      validFrom: '2026-07-01',
      validTo: null,
    })
    const maySettlement = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_MAY,
      payslipIds: ['I7-MAY-SLIP'],
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
    })

    // RED HERE: `SettlementService is not implemented yet — P5-T13 owes it`.
    const settled = await createSettlementService().settle(maySettlement.id, CTX)
    const { rows: may } = await ownerPool().query<{ channel: string }>(
      `SELECT channel FROM payment_instruction WHERE id = $1`,
      [settled.payment_instruction_id],
    )
    expect(may[0]?.channel, 'May reads the cash profile (requirements.md:581)').toBe('cash')

    const julySettlement = await seedSettlementFixture({
      personId: person.id,
      periodRef: P5_PERIOD_JULY,
      payslipIds: ['I7-JULY-SLIP'],
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
    })
    const settledJuly = await createSettlementService().settle(julySettlement.id, CTX)
    const { rows: july } = await ownerPool().query<{ channel: string }>(
      `SELECT channel FROM payment_instruction WHERE id = $1`,
      [settledJuly.payment_instruction_id],
    )
    expect(july[0]?.channel, 'July reads the successor bank profile').toBe('bank')
  })
})

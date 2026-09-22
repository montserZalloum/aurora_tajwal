import { describe, expect, it } from 'vitest'
import { createCorrectionDetector, createInvoiceService } from '../../../src/money/billing/index.js'
import { ownerPool } from '../../setup.js'
import {
  DOC_NEXT_PERIOD,
  DOC_PERIOD,
  reopenDay,
  seedCorrectionsWorld,
  writeContext,
  type DocumentsWorld,
} from '../../fixtures/p7/documents-world.js'

/**
 * `api/test/gates/p7/correction-next-period.spec.ts` — the phase-7 gate row at
 * `docs/phases/phase-7-billing/gate.md:21` (owed by P7-T10):
 *
 *   > same scenario with `next_period_adjustment`: the adjusting lines land on the next draft
 *   > invoice for the contract/package labelled with the period of work; the next invoice's
 *   > `subtotal_adjustments` equals Σ Δ; profitability shows the Δ in the **work's** month.
 *
 * Scenario: `api/test/fixtures/p7/corrections.json` `corrections[1]` (`day_rejected`,
 * 2026-07-14 سمير محمد, Δ −8 h regular) and `corrections[2]` (`manual`, فروقات override,
 * 2026-07-31 خالد عيد, Δ +2 h regular). Rates are the seeded price list (regular 2.5000):
 * Σ Δ = (−8 × 2.5) + (2 × 2.5) = −20.0000 + 5.0000 = **−15.0000** (spec §2.7, 0701 defaults).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Issuing the July invoice and opening the next draft go
 *   through the seam (`createInvoiceService()` — RED today at `owedBy('InvoiceService',
 *   'P7-T07')`); the corrected behaviour is `createCorrectionDetector().detect(…)` (P7-T10).
 * - **Reaches the writer.** The re-open is a `day_classification` UPDATE (the phase-4
 *   subject, R-1); the next draft's `subtotal_adjustments` and the adjusting lines'
 *   `invoice_id`/`period_of_work` are the DETECTOR's output, not the fixture's.
 * - **Golden not from the SUT.** The deltas are corrections.json's; the arithmetic is the
 *   seeded 2.5000 regular rate; the policy is R-11 / 0705.
 */

const HOUR = 3600

async function issueInvoice(world: DocumentsWorld, period: string) {
  const service = createInvoiceService()
  const ctx = writeContext(world.readerUserId)
  const draft = await service.createDraft(
    {
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period,
    },
    ctx,
  )
  return service.issue(draft.invoice.id, {}, ctx)
}

/** The re-open is upstream of billing (R-1): change the phase-4 day, re-derive through the
 *  writer, never hand-write `billing_classification`. */
async function applyRejectedAndOverride(world: DocumentsWorld): Promise<void> {
  const samir = world.people.find((p) => p.nameAr === 'سمير محمد')
  const khaled = world.people.find((p) => p.nameAr === 'خالد عيد')
  if (!samir || !khaled) throw new Error('correction-next-period: fixture persons missing')
  const ctx = writeContext(world.readerUserId, 'rejected day + فروقات override')
  // day_rejected: 2026-07-14 regular 8 → 0 (the day is rejected).
  await reopenDay(world, samir.id, '2026-07-14', [], ctx)
  // manual فروقات override: 2026-07-31 regular 8 → 10.
  await reopenDay(world, khaled.id, '2026-07-31', [{ kind: 'basic', seconds: 10 * HOUR }], ctx)
}

describe('correction-next-period — adjustments land on the next draft (gate.md:21)', () => {
  it('posts the adjusting lines onto the next period draft, labelled with the work month', async () => {
    const world = await seedCorrectionsWorld('next_period_adjustment')
    const july = await issueInvoice(world, DOC_PERIOD)
    const august = await issueInvoice(world, DOC_NEXT_PERIOD)
    await applyRejectedAndOverride(world)

    const { correction_ids } = await createCorrectionDetector().detect(
      writeContext(world.readerUserId, 'rejected day + فروقات override'),
    )
    expect(correction_ids.length).toBe(2)

    const { rows: adjustments } = await ownerPool().query<{
      hour_class: string
      quantity_seconds: number
      period_of_work: string
      invoice_id: string | null
      adjusts_billing_line_id: string | null
    }>(
      `SELECT hour_class, quantity_seconds, period_of_work, invoice_id, adjusts_billing_line_id
         FROM billing_line
        WHERE source_kind = 'adjustment' AND adjusts_billing_line_id IS NOT NULL
        ORDER BY quantity_seconds`,
    )
    expect(adjustments.map((a) => `${a.hour_class}:${a.quantity_seconds}`)).toEqual([
      'regular:-28800',
      'regular:7200',
    ])
    for (const adjustment of adjustments) {
      expect(adjustment.period_of_work, 'the WORK month (spec §5.7.1a), not August').toBe(DOC_PERIOD)
      expect(adjustment.invoice_id, 'it lands on the next period draft').toBe(august.invoice.id)
    }
    // The July invoice is untouched (INV-19) and holds no adjustment.
    expect(july.invoice.status).toBe('issued')
  })

  it("sets the next invoice's subtotal_adjustments to Σ Δ = −15.0000", async () => {
    const world = await seedCorrectionsWorld('next_period_adjustment')
    await issueInvoice(world, DOC_PERIOD)
    const august = await issueInvoice(world, DOC_NEXT_PERIOD)
    await applyRejectedAndOverride(world)

    await createCorrectionDetector().detect(writeContext(world.readerUserId, 'corrections'))

    const { rows } = await ownerPool().query<{ subtotal_adjustments: string; period: string }>(
      'SELECT subtotal_adjustments, period FROM invoice WHERE id = $1',
      [august.invoice.id],
    )
    // (−8 h × 2.5000) + (2 h × 2.5000) = −20.0000 + 5.0000 = −15.0000.
    expect(rows[0]?.subtotal_adjustments).toBe('-15.0000')
    expect(rows[0]?.period).toBe(DOC_NEXT_PERIOD)
  })
})

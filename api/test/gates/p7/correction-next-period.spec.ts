import { describe, expect, it } from 'vitest'
import { createCorrectionDetector, createInvoiceService } from '../../../src/money/billing/index.js'
import { ownerPool } from '../../setup.js'
import {
  addPhase4Day,
  DOC_NEXT_PERIOD,
  DOC_PERIOD,
  personNamed,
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

/*
 * WAVE-2 REWORK (orchestrator, 23 Sep 2026 — R-27). The wave-0 arrange ISSUED an August invoice
 * over an August with no work and then expected adjustments on it: PD-502 refuses an empty draft
 * and 0704's trigger refuses a line on an issued invoice, so both cases were impossible. The
 * routing is R-27's: a `next_period_adjustment` correction's lines are linked to their target
 * through `billing_correction.target_invoice_id` — never «any adjustment with an earlier
 * period_of_work», which would also collect a supersede's re-bill lines (R-23 amended).
 *   · case 1 — an August DRAFT exists when the detector runs (August has work): the lines land on
 *     it at once and the draft's totals are recomputed in the same transaction;
 *   · case 2 — no August draft exists yet: the lines wait (invoice_id NULL, the correction
 *     `routed` with no target), and the NEXT draft of (contract, package) collects them when it is
 *     created — a draft that carries only waiting corrections is not «empty» (PD-502).
 */

async function draftInvoice(world: DocumentsWorld, period: string) {
  return createInvoiceService().createDraft(
    {
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period,
    },
    writeContext(world.readerUserId),
  )
}

async function issueInvoice(world: DocumentsWorld, period: string) {
  const draft = await draftInvoice(world, period)
  return createInvoiceService().issue(draft.invoice.id, {}, writeContext(world.readerUserId))
}

/** August work, so an August draft can exist before the detector runs (case 1). */
async function addAugustWork(world: DocumentsWorld): Promise<void> {
  await addPhase4Day(world, personNamed(world, 'أحمد علي').id, '2026-08-03', [
    { kind: 'basic', seconds: 8 * HOUR },
  ])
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

type AdjustmentRow = {
  hour_class: string
  quantity_seconds: number
  period_of_work: string
  invoice_id: string | null
  status: string
}

async function correctionAdjustments(): Promise<AdjustmentRow[]> {
  const { rows } = await ownerPool().query<AdjustmentRow>(
    `SELECT hour_class, quantity_seconds, period_of_work, invoice_id, status
       FROM billing_line
      WHERE source_kind = 'adjustment' AND adjusts_billing_line_id IS NOT NULL
        AND status <> 'void'
      ORDER BY quantity_seconds`,
  )
  return rows
}

async function subtotalAdjustments(invoiceId: string) {
  const { rows } = await ownerPool().query<{ subtotal_adjustments: string; period: string; status: string }>(
    'SELECT subtotal_adjustments, period, status FROM invoice WHERE id = $1',
    [invoiceId],
  )
  return rows[0]
}

describe('correction-next-period — adjustments land on the next draft (gate.md:21, R-27)', () => {
  it('case 1: an August draft exists — the adjusting lines land on it, labelled with the work month', async () => {
    const world = await seedCorrectionsWorld('next_period_adjustment')
    await addAugustWork(world)
    const july = await issueInvoice(world, DOC_PERIOD)
    const august = await draftInvoice(world, DOC_NEXT_PERIOD)
    const julyLinesBefore = await ownerPool().query(
      'SELECT to_jsonb(bl)::text AS row FROM billing_line bl WHERE invoice_id = $1 ORDER BY id',
      [july.invoice.id],
    )
    await applyRejectedAndOverride(world)

    const { correction_ids } = await createCorrectionDetector().detect(
      writeContext(world.readerUserId, 'rejected day + فروقات override'),
    )
    expect(correction_ids.length).toBe(2)

    const adjustments = await correctionAdjustments()
    expect(adjustments.map((a) => `${a.hour_class}:${a.quantity_seconds}`)).toEqual([
      'regular:-28800',
      'regular:7200',
    ])
    for (const adjustment of adjustments) {
      expect(adjustment.period_of_work, 'the WORK month (spec §5.7.1a), not August').toBe(DOC_PERIOD)
      expect(adjustment.invoice_id, 'it lands on the next period draft').toBe(august.invoice.id)
    }
    const { rows: corrections } = await ownerPool().query<{ status: string; target_invoice_id: string | null }>(
      'SELECT status, target_invoice_id FROM billing_correction ORDER BY id',
    )
    expect(corrections.map((c) => c.status)).toEqual(['routed', 'routed'])
    expect(corrections.every((c) => c.target_invoice_id === august.invoice.id)).toBe(true)

    // (−8 h × 2.5000) + (2 h × 2.5000) = −20.0000 + 5.0000 = −15.0000, recomputed on the draft.
    const row = await subtotalAdjustments(august.invoice.id)
    expect(row?.status).toBe('draft')
    expect(row?.period).toBe(DOC_NEXT_PERIOD)
    expect(row?.subtotal_adjustments).toBe('-15.0000')

    // The July invoice is untouched (INV-19) and holds no adjustment.
    const julyLinesAfter = await ownerPool().query(
      'SELECT to_jsonb(bl)::text AS row FROM billing_line bl WHERE invoice_id = $1 ORDER BY id',
      [july.invoice.id],
    )
    expect(julyLinesAfter.rows).toEqual(julyLinesBefore.rows)
  })

  it('case 2: no August draft yet — the lines wait, and the next draft collects them (Σ Δ = −15.0000)', async () => {
    const world = await seedCorrectionsWorld('next_period_adjustment')
    await issueInvoice(world, DOC_PERIOD)
    await applyRejectedAndOverride(world)

    await createCorrectionDetector().detect(writeContext(world.readerUserId, 'corrections'))

    const waiting = await correctionAdjustments()
    expect(waiting.length).toBe(2)
    expect(waiting.every((a) => a.invoice_id === null), 'no draft yet: the lines wait').toBe(true)
    const { rows: routed } = await ownerPool().query<{ status: string; target_invoice_id: string | null }>(
      'SELECT status, target_invoice_id FROM billing_correction',
    )
    expect(routed.map((c) => `${c.status}:${c.target_invoice_id}`)).toEqual(['routed:null', 'routed:null'])

    // August has no work of its own: the waiting corrections alone make the draft non-empty.
    const august = await draftInvoice(world, DOC_NEXT_PERIOD)
    const landed = await correctionAdjustments()
    expect(landed.every((a) => a.invoice_id === august.invoice.id)).toBe(true)
    expect(landed.every((a) => a.period_of_work === DOC_PERIOD)).toBe(true)

    const row = await subtotalAdjustments(august.invoice.id)
    expect(row?.subtotal_adjustments).toBe('-15.0000')
    expect(row?.period).toBe(DOC_NEXT_PERIOD)
    const { rows: targeted } = await ownerPool().query<{ target_invoice_id: string | null }>(
      'SELECT target_invoice_id FROM billing_correction',
    )
    expect(targeted.every((c) => c.target_invoice_id === august.invoice.id)).toBe(true)
  })
})

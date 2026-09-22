import { describe, expect, it } from 'vitest'
import { createCorrectionDetector, createInvoiceService } from '../../../src/money/billing/index.js'
import { ownerPool } from '../../setup.js'
import {
  DOC_PERIOD,
  reopenDay,
  seedCorrectionsWorld,
  writeContext,
  type DocumentsWorld,
} from '../../fixtures/p7/documents-world.js'

/**
 * `api/test/gates/p7/correction-credit-note.spec.ts` — the phase-7 gate row at
 * `docs/phases/phase-7-billing/gate.md:20` (owed by P7-T10):
 *
 *   > issue an invoice; a flip re-opens two days and their hours change; with
 *   > `correction_policy = credit_note` the detector posts adjusting lines carrying
 *   > `adjusts_billing_line_id` and `period_of_work` = the original month, a **draft credit
 *   > note** appears against that invoice, the originals are byte-identical, and an
 *   > `exception_ledger_entry` exists per correction.
 *
 * R-1 — THE RE-OPEN IS UPSTREAM OF BILLING. The flip changes the phase-4 SUBJECT
 * (`day_classification`, one row per record, updated in place) and billing's output
 * (`billing_classification`) is re-derived by `createBillingClassificationWriter()` (T06),
 * never hand-written. A test that hand-wrote the classification would stay green even if the
 * writer mapped wrongly (ORCHESTRATION §2.5 A: a fixture creates the subject, never the
 * outcome).
 *
 * Scenario: `api/test/fixtures/p7/corrections.json` `corrections[0]` (`cause =
 * attendance_reopened`, `policy = credit_note`, `source_ref.flip_reopens = [2026-07-10,
 * 2026-07-11]`). The two deltas it carries (spec §2.7, spec.md:313-332):
 *   · 2026-07-10 أحمد علي: overtime 2 h → 4 h  ⇒ Δ +2 h overtime
 *   · 2026-07-11 أحمد علي: the 10 h move from the holiday bucket to regular ⇒ Δ +10 h regular,
 *                                                                    −10 h overtime_holiday
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** The arrange step issues the invoice through the seam
 *   (`createInvoiceService().createDraft` then `.issue`) — RED today at
 *   `owedBy('InvoiceService','P7-T07')`. The corrected behaviour is
 *   `createCorrectionDetector().detect(…)` (owed by P7-T10). The earlier outcome is the
 *   SUBJECT here (ORCHESTRATION §2.5 A: an earlier outcome needed as a subject is obtained
 *   through the seam), so the arrange call is the first red — correctly.
 * - **Reaches the writer.** The flip is a `day_classification` UPDATE (the phase-4 subject);
 *   the adjusting lines, the credit note and the ledger entries are the DETECTOR's output.
 * - **Golden not from the SUT.** The deltas come from `corrections.json`; the policy
 *   column from R-11 / 0705.
 * - **Originals byte-identical.** Compared as full rows before/after (gate.md:20).
 * - **Pins sourced.** spec.md:313-332, gate.md:20, corrections.json, R-11, R-5, plus the
 *   P7-T04β review ruling on the credit-note status (`draft`).
 */

const HOUR = 3600

/** Issue the July invoice through the seam — the red arrange call (T07's owedBy). */
async function issueJulyInvoice(world: DocumentsWorld) {
  const service = createInvoiceService()
  const ctx = writeContext(world.readerUserId)
  const draft = await service.createDraft(
    {
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_PERIOD,
    },
    ctx,
  )
  return service.issue(draft.invoice.id, {}, ctx)
}

/** The flip: re-open the phase-4 SUBJECT (a change upstream of billing, R-1) and let the
 *  writer + detector re-derive billing's output — never a hand-written classification. */
async function applyFlip(world: DocumentsWorld): Promise<void> {
  const ahmed = world.people.find((p) => p.nameAr === 'أحمد علي')
  if (!ahmed) throw new Error('correction-credit-note: the fixture seeded no أحمد علي')
  const ctx = writeContext(world.readerUserId, 'flip re-opened two days')
  // 2026-07-10: overtime 2 h → 4 h.
  await reopenDay(
    world,
    ahmed.id,
    '2026-07-10',
    [
      { kind: 'basic', seconds: 8 * HOUR },
      { kind: 'authorised_overtime', seconds: 4 * HOUR },
    ],
    ctx,
  )
  // 2026-07-11: holiday 10 h → basic 10 h (the hours stay; the class changes).
  await reopenDay(
    world,
    ahmed.id,
    '2026-07-11',
    [{ kind: 'basic', seconds: 10 * HOUR }],
    ctx,
  )
}

async function originalsOf(invoiceId: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ row: string }>(
    'SELECT to_jsonb(bl)::text AS row FROM billing_line bl WHERE invoice_id = $1 ORDER BY id',
    [invoiceId],
  )
  return rows.map((r) => r.row)
}

describe('correction-credit-note — the detector posts adjustments onto a credit note (gate.md:20)', () => {
  it('posts one adjusting line per changed class, each with adjusts_billing_line_id and the work month', async () => {
    const world = await seedCorrectionsWorld('credit_note')
    const issued = await issueJulyInvoice(world)
    await applyFlip(world)

    const { correction_ids } = await createCorrectionDetector().detect(
      writeContext(world.readerUserId, 'flip re-opened two days'),
    )
    expect(correction_ids.length, 'two corrected days, one correction each').toBe(2)

    const { rows: adjustments } = await ownerPool().query<{
      hour_class: string
      quantity_seconds: number
      period_of_work: string
      adjusts_billing_line_id: string | null
      source_kind: string
      invoice_id: string | null
      credit_note_id: string | null
    }>(
      `SELECT hour_class, quantity_seconds, period_of_work, adjusts_billing_line_id, source_kind,
              invoice_id, credit_note_id
         FROM billing_line
        WHERE source_kind = 'adjustment' AND adjusts_billing_line_id IS NOT NULL
        ORDER BY hour_class, quantity_seconds`,
    )

    // Δ = after − before, SIGNED (§2.7, E1): +2 h overtime, +10 h regular, −10 h OT-holiday.
    const deltas = adjustments.map((a) => `${a.hour_class}:${a.quantity_seconds}`).toSorted()
    expect(deltas).toEqual(['overtime:7200', 'overtime_holiday:-36000', 'regular:36000'])
    for (const adjustment of adjustments) {
      expect(adjustment.period_of_work, 'the WORK month, not the month the paperwork moved in').toBe(
        DOC_PERIOD,
      )
      expect(adjustment.credit_note_id, 'it lands on a credit note, per the resolved policy').not.toBeNull()
    }
    // The adjusted original is the issued line (never edited — INV-19).
    expect(issued.invoice.status).toBe('issued')
  })

  it('opens a credit note against the issued invoice and leaves the originals byte-identical', async () => {
    const world = await seedCorrectionsWorld('credit_note')
    const issued = await issueJulyInvoice(world)
    const before = await originalsOf(issued.invoice.id)
    await applyFlip(world)

    await createCorrectionDetector().detect(writeContext(world.readerUserId, 'flip'))

    const { rows: notes } = await ownerPool().query<{
      status: string
      invoice_id: string
      number: string | null
    }>('SELECT status, invoice_id, number FROM credit_note WHERE invoice_id = $1', [
      issued.invoice.id,
    ])
    expect(notes.length, 'one credit note carries the corrections').toBe(1)
    // ORCHESTRATOR RULING (P7-T04β review delta, 22 Sep 2026): gate.md:20's «a DRAFT credit
    // note appears» wins. The detector creates the credit note — or appends to one — in
    // status `draft`, so several corrections to the same invoice collect on ONE document.
    // The preparer then submits it (`draft → pending_second_approval`); spec.md:325's
    // «status pending_second_approval» is that NEXT step, not the detector's output.
    expect(notes[0]?.status).toBe('draft')
    expect(notes[0]?.number, 'a credit note is numbered only at issue').toBeNull()

    const after = await originalsOf(issued.invoice.id)
    expect(after, 'the originals are byte-identical (INV-19, gate.md:20)').toEqual(before)
  })

  it('writes one billing_correction and one exception_ledger_entry per corrected day', async () => {
    const world = await seedCorrectionsWorld('credit_note')
    await issueJulyInvoice(world)
    await applyFlip(world)

    await createCorrectionDetector().detect(writeContext(world.readerUserId, 'flip'))

    const { rows } = await ownerPool().query<{
      cause: string
      policy_applied: string
      period_of_work: string
      status: string
      adjusting_billing_line_id: string | null
      exception_ledger_entry_id: string | null
      target_credit_note_id: string | null
    }>(
      `SELECT cause, policy_applied, period_of_work, status, adjusting_billing_line_id,
              exception_ledger_entry_id, target_credit_note_id
         FROM billing_correction ORDER BY original_billing_line_id`,
    )
    expect(rows.length).toBe(2)
    for (const correction of rows) {
      expect(correction.cause).toBe('attendance_reopened')
      expect(correction.policy_applied, 'R-11: the contract column answers').toBe('credit_note')
      expect(correction.period_of_work).toBe(DOC_PERIOD)
      expect(correction.adjusting_billing_line_id, 'a routed correction names its line').not.toBeNull()
      expect(correction.exception_ledger_entry_id, '§5.7.1a: every correction has its ledger entry').not.toBeNull()
      expect(correction.target_credit_note_id, 'it targets the credit note').not.toBeNull()
    }
  })
})

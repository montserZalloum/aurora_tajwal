import { Dec } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { SecondApproverRequired, createInvoiceService } from '../../../src/money/billing/index.js'
import { ownerPool } from '../../setup.js'
import {
  DOC_PERIOD,
  addAttendanceDay,
  countRows,
  seedBillingReason,
  seedDocumentsWorld,
  writeContext,
  type DocumentsWorld,
} from '../../fixtures/p7/documents-world.js'

/**
 * `api/test/gates/p7/supersede-one-transaction.spec.ts` — the phase-7 gate row at
 * `docs/phases/phase-7-billing/gate.md:24` (owed by P7-T07, `InvoiceService.supersede` /
 * `approveSupersede` / `rejectSupersede`):
 *
 *   > supersede = full credit note + replacement draft, both or neither; the original reads
 *   > `superseded` with both links.
 *
 * Spec §2.6: «Supersede an issued invoice = issue a full credit note for it and open a
 * replacement draft linked both ways, in one transaction». 0704's `credit_note_second_approver`
 * CHECK forbids an issued credit note whose approver is its preparer.
 *
 * THE OWNER'S RULING (23 Sep 2026, R-23 / PD-498): the four-eyes rule wins. One user REQUESTS the
 * supersede (a `pending_second_approval` credit note with `purpose = 'supersede'` and no lines;
 * the invoice stays `issued`); a SECOND user approves it, and the approval runs §2.6's one
 * transaction — the credit note issued with prepared_by = the requester and approved_by = the
 * approver, the replacement draft opened, the original `superseded`, linked both ways. The
 * requester approving their own request is `SecondApproverRequired` and moves nothing. 0711 holds
 * the request's home (`credit_note.purpose`, one open supersede per invoice) and defers the
 * `superseded_by_invoice_id` FK to COMMIT so the original can name its replacement before
 * `invoice_one_live_per_scope` lets the replacement in.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Every seam call is `createInvoiceService()`; the arrange
 *   `createDraft`/`issue` and the subjects all throw `owedBy('InvoiceService','P7-T07')`.
 * - **Reaches the writer.** The credit note, its lines, the replacement draft and both links are
 *   the SERVICE's output; the fixture seeds only the attendance the original aggregated.
 * - **Negative controls.** The requester's own approval is refused and leaves every row where it
 *   was; a rejected request leaves the invoice issued.
 * - **Pins sourced.** gate.md:24, spec §2.6 (spec.md:310), 0704 (`credit_note_second_approver`,
 *   `invoice_superseded_names_replacement`, `invoice_immutable_when_issued`), 0711, 0712 (signed
 *   credit-note lines), R-23 and its amendments (P7-RULINGS.md: only an issued invoice; the credit
 *   note is the exact negation at the original's tax rate; re-bill lines are labour, not adjustments).
 */

const HOUR = 3600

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

async function worldWithLines(): Promise<DocumentsWorld> {
  const world = await seedDocumentsWorld({ names: ['ماهر كفنيّ'] })
  const person = world.people[0]
  if (!person) throw new Error('supersede: the fixture seeded no person')
  await addAttendanceDay(world, person.id, `${DOC_PERIOD}-01`, [
    { hour_class: 'regular', seconds: 8 * HOUR },
    { hour_class: 'overtime', seconds: 2 * HOUR },
  ])
  return world
}

async function invoiceRow(id: string) {
  const { rows } = await ownerPool().query<{
    status: string
    superseded_by_invoice_id: string | null
    supersedes_invoice_id: string | null
  }>('SELECT status, superseded_by_invoice_id, supersedes_invoice_id FROM invoice WHERE id = $1', [
    id,
  ])
  return rows[0]
}

/** An issued invoice with a pending supersede request made by the reader. */
async function requested() {
  const world = await worldWithLines()
  const original = await issueJulyInvoice(world)
  const reasonId = await seedBillingReason('SUPERSEDE')
  const request = await createInvoiceService().supersede(
    original.invoice.id,
    { reason_code_id: reasonId, note: 'wrong contract scope' },
    writeContext(world.readerUserId, 'supersede the invoice'),
  )
  return { world, original, request }
}

describe('supersede-one-transaction — requested by one user, executed by a second (gate.md:24, R-23)', () => {
  it('the request is a pending full credit note with no lines; the invoice stays issued', async () => {
    const { world, original, request } = await requested()

    expect(request.credit_note.invoice_id).toBe(original.invoice.id)
    expect(request.credit_note.purpose).toBe('supersede')
    expect(request.credit_note.status).toBe('pending_second_approval')
    expect(request.credit_note.prepared_by).toBe(world.readerUserId)
    expect(request.credit_note.approved_by).toBeNull()
    expect(request.credit_note.number, 'no number is consumed by a request').toBeNull()
    expect(request.replacement_invoice, 'nothing is opened before the second hand').toBeNull()

    expect((await invoiceRow(original.invoice.id))?.status).toBe('issued')
    expect(
      await countRows('SELECT count(*)::text AS count FROM credit_note_line WHERE credit_note_id = $1', [
        request.credit_note.id,
      ]),
    ).toBe(0)
  })

  it('the second user approves: a full credit note is issued and a linked replacement draft opens', async () => {
    const { world, original, request } = await requested()

    const result = await createInvoiceService().approveSupersede(
      original.invoice.id,
      {},
      writeContext(world.approverUserId, 'approve the supersede'),
    )

    // The credit note is against the original, issued, and carries both hands (0704's CHECK).
    expect(result.credit_note.id).toBe(request.credit_note.id)
    expect(result.credit_note.invoice_id).toBe(original.invoice.id)
    expect(result.credit_note.status).toBe('issued')
    expect(result.credit_note.prepared_by).toBe(world.readerUserId)
    expect(result.credit_note.approved_by).toBe(world.approverUserId)
    expect(result.credit_note.number, 'numbered at issue (DD-10)').not.toBeNull()
    // The replacement is a fresh DRAFT, linked back to the original.
    expect(result.replacement_invoice?.status).toBe('draft')
    expect(result.replacement_invoice?.supersedes_invoice_id).toBe(original.invoice.id)

    const row = await invoiceRow(original.invoice.id)
    expect(row?.status, 'the original shows superseded on its face').toBe('superseded')
    expect(row?.superseded_by_invoice_id).toBe(result.replacement_invoice?.id)
  })

  it('credits every original line: the credit note is FULL', async () => {
    const { world, original } = await requested()

    const result = await createInvoiceService().approveSupersede(
      original.invoice.id,
      {},
      writeContext(world.approverUserId, 'approve'),
    )

    const originals = await countRows(
      'SELECT count(*)::text AS count FROM billing_line WHERE invoice_id = $1',
      [original.invoice.id],
    )
    const credited = await countRows(
      'SELECT count(*)::text AS count FROM credit_note_line WHERE credit_note_id = $1 AND voided_at IS NULL',
      [result.credit_note.id],
    )
    expect(originals, 'the original aggregated lines').toBeGreaterThan(0)
    expect(credited, 'a full credit note credits every aggregated line').toBe(originals)
  })

  it('the credit note is exactly minus the original, and the replacement re-bills the same figures (R-23 amended)', async () => {
    const { world, original } = await requested()

    const result = await createInvoiceService().approveSupersede(
      original.invoice.id,
      {},
      writeContext(world.approverUserId, 'approve'),
    )

    // Signed lines at the ORIGINAL's tax rate; truncation toward zero is symmetric, so the credit
    // is the exact negation (0712 lets the lines be signed).
    expect(new Dec(result.credit_note.total).eq(new Dec(original.invoice.total).neg())).toBe(true)
    expect(new Dec(result.credit_note.tax).eq(new Dec(original.invoice.tax).neg())).toBe(true)
    expect(
      new Dec(result.credit_note.grand_total).eq(new Dec(original.invoice.grand_total).neg()),
      `credit ${result.credit_note.grand_total} = −${original.invoice.grand_total}`,
    ).toBe(true)
    // The replacement aggregates the re-bill lines as labour, never as adjustments (§1.2).
    const replacement = result.replacement_invoice
    if (!replacement) throw new Error('supersede: no replacement was opened')
    expect(new Dec(replacement.total).eq(new Dec(original.invoice.total))).toBe(true)
    expect(new Dec(replacement.subtotal_adjustments).isZero()).toBe(true)
    expect(replacement.line_row_count).toBe(original.invoice.line_row_count)
  })

  it('a draft invoice cannot be superseded (409): only an issued one can (R-23 amended)', async () => {
    const world = await worldWithLines()
    const draft = await createInvoiceService().createDraft(
      {
        commercial_contract_id: world.org.commercialContractId,
        work_package_id: world.org.workPackageId,
        period: DOC_PERIOD,
      },
      writeContext(world.readerUserId),
    )
    const reasonId = await seedBillingReason('SUPERSEDE')

    await expect(
      createInvoiceService().supersede(
        draft.invoice.id,
        { reason_code_id: reasonId },
        writeContext(world.readerUserId, 'supersede a draft'),
      ),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('the requester cannot approve their own supersede, and nothing moves', async () => {
    const { world, original, request } = await requested()

    await expect(
      createInvoiceService().approveSupersede(
        original.invoice.id,
        {},
        writeContext(world.readerUserId, 'approve my own request'),
      ),
    ).rejects.toBeInstanceOf(SecondApproverRequired)

    expect((await invoiceRow(original.invoice.id))?.status).toBe('issued')
    const { rows } = await ownerPool().query<{ status: string; approved_by: string | null }>(
      'SELECT status, approved_by FROM credit_note WHERE id = $1',
      [request.credit_note.id],
    )
    expect(rows[0]).toEqual({ status: 'pending_second_approval', approved_by: null })
    expect(
      await countRows('SELECT count(*)::text AS count FROM invoice WHERE supersedes_invoice_id = $1', [
        original.invoice.id,
      ]),
      'no replacement was opened',
    ).toBe(0)
  })

  it('a rejected request voids the credit note and leaves the invoice issued', async () => {
    const { world, original, request } = await requested()

    const result = await createInvoiceService().rejectSupersede(
      original.invoice.id,
      { reason: 'the scope was right after all' },
      writeContext(world.approverUserId, 'reject the supersede'),
    )

    expect(result.credit_note.id).toBe(request.credit_note.id)
    expect(result.credit_note.status).toBe('void')
    expect(result.replacement_invoice).toBeNull()
    expect((await invoiceRow(original.invoice.id))?.status).toBe('issued')
  })

  it('a second request while one is pending is refused with 409', async () => {
    const { world, original } = await requested()
    const reasonId = await seedBillingReason('SUPERSEDE')

    await expect(
      createInvoiceService().supersede(
        original.invoice.id,
        { reason_code_id: reasonId },
        writeContext(world.approverUserId, 'supersede again'),
      ),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('leaves the original invoice lines byte-identical (INV-19)', async () => {
    const { world, original } = await requested()
    const before = (
      await ownerPool().query<{ row: string }>(
        'SELECT to_jsonb(bl)::text AS row FROM billing_line bl WHERE invoice_id = $1 ORDER BY id',
        [original.invoice.id],
      )
    ).rows.map((r) => r.row)

    await createInvoiceService().approveSupersede(
      original.invoice.id,
      {},
      writeContext(world.approverUserId, 'approve'),
    )

    const after = (
      await ownerPool().query<{ row: string }>(
        'SELECT to_jsonb(bl)::text AS row FROM billing_line bl WHERE invoice_id = $1 ORDER BY id',
        [original.invoice.id],
      )
    ).rows.map((r) => r.row)
    expect(after).toEqual(before)
  })
})

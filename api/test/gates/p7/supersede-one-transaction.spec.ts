import { describe, expect, it } from 'vitest'
import { createInvoiceService } from '../../../src/money/billing/index.js'
import { ownerPool } from '../../setup.js'
import {
  DOC_PERIOD,
  addAttendanceDay,
  seedBillingReason,
  seedDocumentsWorld,
  writeContext,
  type DocumentsWorld,
} from '../../fixtures/p7/documents-world.js'

/**
 * `api/test/gates/p7/supersede-one-transaction.spec.ts` — the phase-7 gate row at
 * `docs/phases/phase-7-billing/gate.md:24` (owed by P7-T07, `InvoiceService.supersede`):
 *
 *   > supersede = full credit note + replacement draft, both or neither; the original reads
 *   > `superseded` with both links.
 *
 * Spec §2.6: «Supersede an issued invoice = issue a full credit note for it and open a
 * replacement draft linked both ways, in one transaction; the original shows `superseded`
 * on its face.» 0704's `invoice_superseded_names_replacement` CHECK and the
 * `invoice_immutable_when_issued` trigger (only `status` and `superseded_by_invoice_id` may
 * move) are the schema rails this service must satisfy.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** Every seam call is `createInvoiceService()`; the arrange
 *   `createDraft`/`issue` and the subject `supersede` all throw
 *   `owedBy('InvoiceService','P7-T07')`.
 * - **Reaches the writer.** The credit note, the replacement draft and both links are the
 *   SERVICE's output; the fixture seeds only the billing lines the original aggregated.
 * - **Pins sourced.** gate.md:24, spec §2.6 (spec.md:310), 0704 (`invoice_superseded_names_
 *   replacement`, `invoice_immutable_when_issued`).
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

describe('supersede-one-transaction — a credit note and a replacement draft, atomically (gate.md:24)', () => {
  it('returns a full credit note and a linked replacement draft; the original reads superseded', async () => {
    const world = await worldWithLines()
    const original = await issueJulyInvoice(world)
    const reasonId = await seedBillingReason('SUPERSEDE')

    const result = await createInvoiceService().supersede(
      original.invoice.id,
      { reason_code_id: reasonId, note: 'wrong contract scope' },
      writeContext(world.readerUserId, 'supersede the invoice'),
    )

    // The credit note is against the original and is issued (spec §2.6).
    expect(result.credit_note.invoice_id).toBe(original.invoice.id)
    expect(result.credit_note.status).toBe('issued')
    // The replacement is a fresh DRAFT, linked back to the original.
    expect(result.replacement_invoice.status).toBe('draft')
    expect(result.replacement_invoice.supersedes_invoice_id).toBe(original.invoice.id)

    const { rows } = await ownerPool().query<{
      status: string
      superseded_by_invoice_id: string | null
      supersedes_invoice_id: string | null
    }>(
      'SELECT status, superseded_by_invoice_id, supersedes_invoice_id FROM invoice WHERE id = $1',
      [original.invoice.id],
    )
    expect(rows[0]?.status, 'the original shows superseded on its face').toBe('superseded')
    expect(rows[0]?.superseded_by_invoice_id).toBe(result.replacement_invoice.id)
  })

  it('credits every original line: the credit note is FULL', async () => {
    const world = await worldWithLines()
    const original = await issueJulyInvoice(world)
    const reasonId = await seedBillingReason('SUPERSEDE')

    const result = await createInvoiceService().supersede(
      original.invoice.id,
      { reason_code_id: reasonId },
      writeContext(world.readerUserId, 'supersede'),
    )

    const { rows: originals } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM billing_line WHERE invoice_id = $1',
      [original.invoice.id],
    )
    const { rows: credited } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM credit_note_line WHERE credit_note_id = $1',
      [result.credit_note.id],
    )
    expect(credited[0]?.count, 'a full credit note credits every aggregated line').toBe(
      originals[0]?.count,
    )
  })

  it('leaves the original invoice lines byte-identical (INV-19)', async () => {
    const world = await worldWithLines()
    const original = await issueJulyInvoice(world)
    const before = (
      await ownerPool().query<{ row: string }>(
        'SELECT to_jsonb(bl)::text AS row FROM billing_line bl WHERE invoice_id = $1 ORDER BY id',
        [original.invoice.id],
      )
    ).rows.map((r) => r.row)
    const reasonId = await seedBillingReason('SUPERSEDE')

    await createInvoiceService().supersede(
      original.invoice.id,
      { reason_code_id: reasonId },
      writeContext(world.readerUserId, 'supersede'),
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

import { describe, expect, it } from 'vitest'
import { today } from '../../../src/platform/time.js'
import { createInvoiceService, grandTotal, taxAmount } from '../../../src/money/billing/index.js'
import { ownerPool } from '../../setup.js'
import {
  DOC_PERIOD,
  addAttendanceDay,
  seedDocumentsWorld,
  writeContext,
  type DocumentsWorld,
} from '../../fixtures/p7/documents-world.js'

/**
 * `api/test/gates/p7/invoice-issue-freezes.spec.ts` — the phase-7 gate row at
 * `docs/phases/phase-7-billing/gate.md:25` (owed by P7-T07):
 *
 *   > issue assigns `INV-YYYY-NNNN` from the sequence inside the transaction, stamps every
 *   > source line `invoiced`, stores `issued_snapshot`, computes `grand_total` at 3 dp
 *   > through `truncate`; …
 *
 * Spec §2.6: in ONE transaction the issue assigns `number` from the legal entity's yearly
 * `document_number_sequence`, sets `issued_at/by`, stamps `invoice_id` and `status =
 * invoiced` on every aggregated billing line, computes `tax = truncate(total × tax_rate, 4)`
 * and `grand_total = truncate(total + tax, 3)`, and stores `issued_snapshot`. The tax rate is
 * 0701's default 0.1600 (DD-10, `unconfirmed`).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createInvoiceService().createDraft` then `.issue` throw
 *   `owedBy('InvoiceService','P7-T07')`.
 * - **Reaches the writer.** The number, the stamped lines, the snapshot and the document
 *   money are the SERVICE's output; the fixture seeds only the source billing lines.
 * - **Golden not from the SUT.** tax/grand_total through `money/billing/amounts.ts` (R-6,
 *   PD-17 amended); 0.1600 from 0701; 3 dp from DD-10.
 */

const HOUR = 3600

async function worldWithLines(): Promise<DocumentsWorld> {
  const world = await seedDocumentsWorld({ names: ['ماهر كفنيّ', 'سمير محمد'] })
  const [first, second] = world.people
  if (!first || !second) throw new Error('invoice-issue: fixture seeded too few persons')
  await addAttendanceDay(world, first.id, `${DOC_PERIOD}-01`, [
    { hour_class: 'regular', seconds: 8 * HOUR },
    { hour_class: 'overtime', seconds: 2 * HOUR },
  ])
  await addAttendanceDay(world, second.id, `${DOC_PERIOD}-02`, [
    { hour_class: 'regular', seconds: 8 * HOUR },
  ])
  return world
}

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

describe('invoice-issue-freezes — numbering, stamping, snapshot and money (gate.md:25)', () => {
  it('assigns INV-2026-0001 from the sequence inside the transaction', async () => {
    const world = await worldWithLines()

    const issued = await issueJulyInvoice(world)

    // D5: the issue instant, not the invoice period, determines the number year.
    expect(issued.invoice.number).toMatch(new RegExp(`^INV-${today().slice(0, 4)}-\\d{4}$`))
    expect(issued.invoice.status).toBe('issued')
    expect(issued.invoice.issued_at).not.toBeNull()
    expect(issued.invoice.issued_by).toBe(world.readerUserId)
    const { rows } = await ownerPool().query<{ next: number }>(
      `SELECT next FROM document_number_sequence
        WHERE legal_entity_id = $1 AND doc_kind = 'invoice' AND year = 2026`,
      [world.org.legalEntityId],
    )
    expect(rows[0]?.next, 'the counter advanced in the same transaction').toBe(2)
  })

  it('stamps every aggregated source line invoiced with the invoice id', async () => {
    const world = await worldWithLines()

    const issued = await issueJulyInvoice(world)

    const { rows } = await ownerPool().query<{ status: string; invoice_id: string | null; n: string }>(
      `SELECT status, invoice_id, count(*)::text AS n FROM billing_line
        WHERE commercial_contract_id = $1 AND period_of_work = $2
        GROUP BY status, invoice_id`,
      [world.org.commercialContractId, DOC_PERIOD],
    )
    expect(rows.length, 'one group: every line invoiced onto this invoice').toBe(1)
    expect(rows[0]?.status).toBe('invoiced')
    expect(rows[0]?.invoice_id).toBe(issued.invoice.id)
    expect(Number(rows[0]?.n)).toBe(3)
  })

  it('stores issued_snapshot and computes tax 16 % / grand_total at 3 dp', async () => {
    const world = await worldWithLines()

    const issued = await issueJulyInvoice(world)

    expect(issued.invoice.issued_snapshot, '§2.6: the rendered aggregation frozen at issue').not.toBeNull()
    expect(issued.invoice.tax_rate).toBe('0.1600')

    const { rows } = await ownerPool().query<{ total: string }>(
      'SELECT COALESCE(sum(amount), 0)::text AS total FROM billing_line WHERE invoice_id = $1',
      [issued.invoice.id],
    )
    const total = rows[0]?.total ?? '0'
    // 8h×2.5 + 2h×3.75 + 8h×2.5 = 47.5000
    expect(issued.invoice.total).toBe('47.5000')
    expect(issued.invoice.tax).toBe(taxAmount(total, '0.1600'))
    expect(issued.invoice.grand_total).toBe(grandTotal(total, issued.invoice.tax))
    expect(issued.invoice.grand_total).toMatch(/^-?\d+\.\d{3}$/)
  })
})

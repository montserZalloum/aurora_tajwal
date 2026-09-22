import { describe, expect, it } from 'vitest'
import { createInvoiceService } from '../../../src/money/billing/index.js'
import { ownerPool } from '../../setup.js'
import {
  DOC_PERIOD,
  addAttendanceDay,
  scopeContext,
  seedDocumentsWorld,
  writeContext,
  type DocumentsWorld,
} from '../../fixtures/p7/documents-world.js'

/**
 * `api/test/gates/p7/invoice-aggregation-no-names.spec.ts` — the phase-7 gate row at
 * `docs/phases/phase-7-billing/gate.md:25` (owed by P7-T07):
 *
 *   > no `person_id` or name reaches `invoice_line` (schema + string search of the rendered
 *   > preview); an invoice row aggregates lines of ONE unit_rate — a mid-month rate change
 *   > yields two rows (R-5 amended).
 *
 * FR-BIL-1 / spec §1.2: «aggregated BY TITLE, no names. A person never appears on an invoice
 * line.» The schema half is GREEN today (`invoice_line`, 0704, has no person column) and is
 * SABOTAGE-PROVEN; the rendered half is RED through T07's `previewHtml`.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** The rendered-document case calls
 *   `createInvoiceService().createDraft` / `.issue` / `.previewHtml` —
 *   `owedBy('InvoiceService','P7-T07')`.
 * - **Negative control is reachable.** The no-names search runs over an issued invoice whose
 *   source lines DO carry those persons, so a name leak is reachable.
 * - **Pins sourced.** gate.md:25, FR-BIL-1, spec §1.2, 0704 (E7/R-5 amended: one rate per row).
 */

const HOUR = 3600

async function worldWithLines(): Promise<DocumentsWorld> {
  const world = await seedDocumentsWorld({ names: ['ماهر كفنيّ', 'سمير محمد'] })
  const [first, second] = world.people
  if (!first || !second) throw new Error('invoice-aggregation: fixture seeded too few persons')
  await addAttendanceDay(world, first.id, `${DOC_PERIOD}-01`, [
    { hour_class: 'regular', seconds: 8 * HOUR },
  ])
  await addAttendanceDay(world, second.id, `${DOC_PERIOD}-02`, [
    { hour_class: 'regular', seconds: 8 * HOUR },
  ])
  return world
}

describe('invoice-aggregation-no-names — no person on an invoice line (gate.md:25)', () => {
  it('the invoice_line table has no person column (GREEN, sabotage-proven)', async () => {
    const { rows } = await ownerPool().query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'invoice_line'`,
    )
    const columns = rows.map((r) => r.column_name)
    expect(columns.length, 'the table exists and was read').toBeGreaterThan(10)
    for (const forbidden of ['person_id', 'person_name', 'name_ar', 'name_en', 'employee_name']) {
      expect(columns, `${forbidden} must not exist on invoice_line (FR-BIL-1)`).not.toContain(
        forbidden,
      )
    }
  })

  it('aggregates lines of ONE unit_rate: a mid-month rate change yields two rows (R-5 amended)', async () => {
    const world = await worldWithLines()
    const first = world.people[0]
    if (!first) throw new Error('invoice-aggregation: no first person')
    // A second day for the SAME person at a DIFFERENT sale rate (a mid-month rate change).
    const changed = await addAttendanceDay(world, first.id, `${DOC_PERIOD}-05`, [
      { hour_class: 'regular', seconds: 8 * HOUR },
    ])
    const lineId = changed.lineIds[0]
    await ownerPool().query(
      "UPDATE billing_line SET unit_rate = '3.0000', exact_amount = '24.0000', amount = '24.0000' WHERE id = $1",
      [lineId],
    )

    const preview = await createInvoiceService().preview(
      {
        commercial_contract_id: world.org.commercialContractId,
        work_package_id: world.org.workPackageId,
        period: DOC_PERIOD,
      },
      scopeContext(world.org),
    )

    const regular = preview.lines.filter((line) => line.hour_class === 'regular')
    expect(regular.length, 'one row per unit_rate, same title × class').toBe(2)
    expect(regular.map((line) => line.unit_rate).toSorted()).toEqual(['2.5000', '3.0000'])
  })

  it('the rendered preview.html contains no seeded person name', async () => {
    const world = await worldWithLines()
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
    const issued = await service.issue(draft.invoice.id, {}, ctx)

    const html = await service.previewHtml(scopeContext(world.org), issued.invoice.id)
    for (const person of world.people) {
      expect(html, `«${person.nameAr}» must not appear on the invoice`).not.toContain(person.nameAr)
    }
  })
})

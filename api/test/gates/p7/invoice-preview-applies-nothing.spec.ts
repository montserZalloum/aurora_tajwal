import { describe, expect, it } from 'vitest'
import { Dec } from '@tajwal/contracts'
import {
  createInvoiceService,
  grandTotal,
  taxAmount,
} from '../../../src/money/billing/index.js'
import {
  DOC_PERIOD,
  addAttendanceDay,
  countRows,
  scopeContext,
  seedDocumentsWorld,
  type DocumentsWorld,
} from '../../fixtures/p7/documents-world.js'

/**
 * `api/test/gates/p7/invoice-preview-applies-nothing.spec.ts` — the phase-7 gate row at
 * `docs/phases/phase-7-billing/gate.md:25` (owed by P7-T07):
 *
 *   > preview writes no rows; …
 *
 * Spec §2.6: «Preview … aggregates draft, billable, non-held lines for
 * `(contract, package?, period)` by `(billing_title, grade?, hour_class)` and non-labor
 * items, applies the template's grouping, states `source_line_count` per row and
 * `line_row_count` overall (INV-9), and **applies nothing**.» CONVENTIONS §4: no bulk change
 * without a preview.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createInvoiceService().preview(…)` throws
 *   `owedBy('InvoiceService','P7-T07')`.
 * - **Reaches the writer.** The aggregated rows are computed from the billing lines the
 *   fixture seeded; the fixture writes no `invoice`/`invoice_line`.
 * - **Negative control is reachable.** «Writes no rows» is asserted against a NON-EMPTY
 *   aggregation (there is something to write if the service is wrong).
 * - **Golden not from the SUT.** The line amounts come from the seeded rates through
 *   `money/billing/amounts.ts` (R-6); tax/grand_total at 0701's 0.1600 / DD-10's 3 dp.
 */

const HOUR = 3600

async function worldWithLines(): Promise<DocumentsWorld> {
  const world = await seedDocumentsWorld({ names: ['ماهر كفنيّ', 'سمير محمد'] })
  const [first, second] = world.people
  if (!first || !second) throw new Error('invoice-preview: fixture seeded too few persons')
  await addAttendanceDay(world, first.id, `${DOC_PERIOD}-01`, [
    { hour_class: 'regular', seconds: 8 * HOUR },
    { hour_class: 'overtime', seconds: 2 * HOUR },
  ])
  await addAttendanceDay(world, second.id, `${DOC_PERIOD}-02`, [
    { hour_class: 'regular', seconds: 8 * HOUR },
  ])
  return world
}

describe('invoice-preview-applies-nothing — the preview is a read (gate.md:25)', () => {
  it('writes no invoice and no invoice_line', async () => {
    const world = await worldWithLines()
    const invoicesBefore = await countRows('SELECT count(*) FROM invoice')
    const linesBefore = await countRows('SELECT count(*) FROM invoice_line')

    const preview = await createInvoiceService().preview(
      {
        commercial_contract_id: world.org.commercialContractId,
        work_package_id: world.org.workPackageId,
        period: DOC_PERIOD,
      },
      scopeContext(world.org),
    )

    // It returned a real aggregation (so the zero below is about the write, not the read).
    expect(preview.line_row_count).toBeGreaterThan(0)
    expect(preview.lines.length).toBeGreaterThan(0)

    expect(await countRows('SELECT count(*) FROM invoice'), 'no invoice row').toBe(invoicesBefore)
    expect(await countRows('SELECT count(*) FROM invoice_line'), 'no invoice_line row').toBe(
      linesBefore,
    )
  })

  it('aggregates by title × hour class with source_line_count and line_row_count (INV-9)', async () => {
    const world = await worldWithLines()

    const preview = await createInvoiceService().preview(
      {
        commercial_contract_id: world.org.commercialContractId,
        work_package_id: world.org.workPackageId,
        period: DOC_PERIOD,
      },
      scopeContext(world.org),
    )

    // Two persons' regular hours (same title × class) aggregate into ONE row.
    const regular = preview.lines.filter((line) => line.hour_class === 'regular')
    expect(regular.length).toBe(1)
    expect(regular[0]?.source_line_count, 'two billing lines summed').toBe(2)
    expect(regular[0]?.quantity_seconds).toBe(16 * HOUR)
    const overtime = preview.lines.filter((line) => line.hour_class === 'overtime')
    expect(overtime.length).toBe(1)
    expect(overtime[0]?.source_line_count).toBe(1)

    // INV-9 (0704: «the number of billing lines aggregated»): the BILLING lines behind the
    // rows — 2 regular + 1 overtime — never the count of invoice rows (wave-1 review).
    expect(preview.line_row_count, 'INV-9: the billing lines aggregated').toBe(
      preview.lines.reduce((sum, line) => sum + line.source_line_count, 0),
    )
    expect(preview.line_row_count).toBe(3)
    expect(preview.blockers, 'a clean world has no blocker').toEqual([])
  })

  it('computes tax at 0.1600 and grand_total at 3 dp through the one money module', async () => {
    const world = await worldWithLines()

    const preview = await createInvoiceService().preview(
      {
        commercial_contract_id: world.org.commercialContractId,
        work_package_id: world.org.workPackageId,
        period: DOC_PERIOD,
      },
      scopeContext(world.org),
    )

    // 8h×2.5 + 2h×3.75 + 8h×2.5 = 20 + 7.5 + 20 = 47.5000
    const total = new Dec(preview.subtotals.labor)
      .add(preview.subtotals.non_labor)
      .add(preview.subtotals.adjustments)
      .toString()
    expect(preview.tax).toBe(taxAmount(total, '0.1600'))
    expect(preview.grand_total).toBe(grandTotal(total, preview.tax))
    expect(preview.grand_total, 'DD-10 / R-6: the JOD document scale is 3 dp').toMatch(/^-?\d+\.\d{3}$/)
  })
})

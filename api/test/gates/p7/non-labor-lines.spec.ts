import { describe, expect, it } from 'vitest'
import { createInvoiceService, createNonLaborService } from '../../../src/money/billing/index.js'
import { ownerPool } from '../../setup.js'
import {
  DOC_PERIOD,
  addAttendanceDay,
  insertRow,
  nextDocId,
  scopeContext,
  seedDocumentsWorld,
  writeContext,
  type DocumentsWorld,
} from '../../fixtures/p7/documents-world.js'

/**
 * `api/test/gates/p7/non-labor-lines.spec.ts` — the phase-7 gate row at
 * `docs/phases/phase-7-billing/gate.md:34` (owed by P7-T07):
 *
 *   > a usage row → one `non_labor` billing line → a separate invoice line from labour;
 *   > kinds come from the lookup, adding one needs no code.
 *
 * Spec §1.1 (PLAN): «the PRD has the catalog and says the items appear on the invoice; this
 * is the row that puts them there. Each usage produces exactly one
 * `billing_line(source_kind = non_labor)`», pinned by 0703's `billing_line_one_non_labor`
 * partial unique index on `non_labor_usage_id`. `non_labor_item.kind_id` points at the
 * phase-1 `non_labor_kind` LOOKUP (0102), never an enum, so a new kind is a row, not a
 * migration (spec §1.1 PLAN, third meeting §4.6).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createNonLaborService().recordUsage(…)` and the invoice
 *   preview throw `owedBy('NonLaborService'|'InvoiceService','P7-T07')`.
 * - **Reaches the writer.** The billing line, its `non_labor_usage_id` link and the separate
 *   invoice line are the SERVICE's output; the fixture seeds only the item and the usage
 *   request.
 * - **Pins sourced.** gate.md:34, spec §1.1 (PLAN), FR-BIL-2, 0703 (`billing_line_one_non_labor`).
 */

const HOUR = 3600

async function seedItem(world: DocumentsWorld, kindId: string): Promise<{ itemId: string; seriesId: string }> {
  const itemId = nextDocId('NLIT')
  const seriesId = nextDocId('NLIS')
  await insertRow('non_labor_item_series', {
    id: seriesId,
    legal_entity_id: world.org.legalEntityId,
    commercial_contract_id: world.org.commercialContractId,
  })
  await insertRow('non_labor_item', {
    id: itemId,
    commercial_contract_id: world.org.commercialContractId,
    series_id: seriesId,
    kind_id: kindId,
    description_ar: 'كرين 50 طن',
    uom: 'unit',
    unit_rate: '100.0000',
    valid_from: `${DOC_PERIOD}-01`,
  })
  return { itemId, seriesId }
}

describe('non-labor-lines — one usage, one line, its own invoice row (gate.md:34)', () => {
  it('records a usage, which produces exactly one non_labor billing line', async () => {
    const world = await seedDocumentsWorld()
    const kind = world.lookups.nonLaborKindIds[0]
    const item = await seedItem(world, kind)

    const recorded = await createNonLaborService().recordUsage(
      {
        series_id: item.seriesId,
        work_package_id: world.org.workPackageId,
        used_on: `${DOC_PERIOD}-15`,
        quantity: '2.0000',
      },
      writeContext(world.readerUserId, 'record a crane usage'),
    )

    const { rows } = await ownerPool().query<{
      id: string
      source_kind: string
      hour_class: string
      quantity: string
      unit_rate: string
      amount: string
      billing_line_id: string | null
    }>(
      `SELECT bl.id, bl.source_kind, bl.hour_class, bl.quantity, bl.unit_rate, bl.amount,
              nlu.billing_line_id
         FROM billing_line bl
         JOIN non_labor_usage nlu ON nlu.id = bl.non_labor_usage_id
        WHERE bl.non_labor_usage_id = $1`,
      [recorded.usage.id],
    )
    expect(rows.length, 'exactly one line per usage (0703 one-original index)').toBe(1)
    expect(rows[0]?.source_kind).toBe('non_labor')
    expect(rows[0]?.hour_class).toBe('non_labor')
    // 2 × 100.0000 = 200.0000 through money/billing/amounts.ts (R-6).
    expect(rows[0]?.amount).toBe('200.0000')
    expect(rows[0]?.billing_line_id, 'the usage names its line').toBe(rows[0]?.id)
  })

  it('puts the non_labor line on the invoice as a SEPARATE row from labour', async () => {
    const world = await seedDocumentsWorld({ names: ['ماهر كفنيّ'] })
    const person = world.people[0]
    if (!person) throw new Error('non-labor-lines: the fixture seeded no person')
    await addAttendanceDay(world, person.id, `${DOC_PERIOD}-01`, [
      { hour_class: 'regular', seconds: 8 * HOUR },
    ])
    const item = await seedItem(world, world.lookups.nonLaborKindIds[0])
    await createNonLaborService().recordUsage(
      {
        series_id: item.seriesId,
        work_package_id: world.org.workPackageId,
        used_on: `${DOC_PERIOD}-15`,
        quantity: '2.0000',
      },
      writeContext(world.readerUserId, 'record a usage'),
    )

    const preview = await createInvoiceService().preview(
      {
        commercial_contract_id: world.org.commercialContractId,
        work_package_id: world.org.workPackageId,
        period: DOC_PERIOD,
      },
      scopeContext(world.org),
    )

    const nonLabor = preview.lines.filter((line) => line.hour_class === 'non_labor')
    const labor = preview.lines.filter((line) => line.hour_class !== 'non_labor')
    expect(nonLabor.length, 'the usage is its own invoice row').toBe(1)
    expect(nonLabor[0]?.non_labor_item_id).toBe(item.itemId)
    expect(labor.length, 'labour is aggregated separately').toBeGreaterThan(0)
    expect(preview.subtotals.non_labor).toBe('200.0000')
  })

  it('a kind added to the lookup needs no code (the lookup, not an enum)', async () => {
    const world = await seedDocumentsWorld()
    // `seedLookupsFixture` already owns NKND1/NKND2; use an independent fixture namespace
    // so this lookup extension remains isolated and deterministic.
    const newKindId = nextDocId('NKNEW')
    await insertRow('non_labor_kind', {
      id: newKindId,
      code: 'SCAFFOLD',
      name_ar: 'سقالات',
    })
    const item = await seedItem(world, newKindId)

    const recorded = await createNonLaborService().recordUsage(
      {
        series_id: item.seriesId,
        work_package_id: world.org.workPackageId,
        used_on: `${DOC_PERIOD}-16`,
        quantity: '1.0000',
      },
      writeContext(world.readerUserId, 'record a new-kind usage'),
    )
    expect(recorded.usage.non_labor_item_id).toBe(item.itemId)
  })
})

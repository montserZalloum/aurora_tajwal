import { commercialContractSuccessorSchema } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createCommercialContractService } from '../../../src/kernel/org/index.js'
import { createQuotationService } from '../../../src/money/billing/index.js'
import {
  DOC_PERIOD,
  countRows,
  insertRow,
  nextDocId,
  scopeContext,
  seedDocumentsWorld,
  writeContext,
  type DocumentsWorld,
} from '../../fixtures/p7/documents-world.js'
import { ownerPool } from '../../setup.js'

/**
 * `api/test/gates/p7/quotation-accept-preview.spec.ts` — the phase-7 gate row at
 * `docs/phases/phase-7-billing/gate.md:33` (owed by P7-T08):
 *
 *   > accept preview lists every `price_list_item` row (title/grade and person lines) before
 *   > any write; accept without evidence → 422; …
 *
 * Spec §2.11 / §1.3: acceptance writes `price_list_item` rows (title/grade lines) and
 * PERSON-specific rows (`price_list_item.person_id`, 0707) for the contract's price list,
 * AFTER a preview that lists every row it will create. CONVENTIONS §4: no bulk change without
 * a preview. 0707's `quotation_acceptance_complete` CHECK requires `accepted_evidence_key`
 * on an accepted quotation (the 422 the API must raise before the write).
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createQuotationService().acceptPreview(…)` and `.accept(…)`
 *   throw `owedBy('QuotationService','P7-T08')`.
 * - **Reaches the writer.** The preview rows and the created `price_list_item` rows are the
 *   SERVICE's output; the fixture seeds only the quotation (the subject) and the contract's
 *   existing price list.
 * - **Negative control is reachable.** «Zero new price_list_item rows after preview» is
 *   asserted on a quotation that WOULD create rows, so the preview's silence is testable.
 * - **Pins sourced.** gate.md:33, spec §1.3/§2.11, 0707 (E13 `quotation_acceptance_complete`).
 */

/** A sent quotation (the SUBJECT of accept) with one title/grade line and one person line. */
async function seedSentQuotation(
  world: DocumentsWorld,
  commercialContractId = world.org.commercialContractId,
): Promise<string> {
  const person = world.people[0]
  if (!person) throw new Error('quotation-accept-preview: the fixture seeded no person')
  const quotationId = nextDocId('QTNO')
  await insertRow('quotation', {
    id: quotationId,
    client_id: world.org.clientId,
    status: 'sent',
    title_ar: 'عرض سعر صيانة',
    valid_from: `${DOC_PERIOD}-01`,
    prepared_by: world.readerUserId,
    sent_at: new Date(),
    commercial_contract_id: commercialContractId,
  })
  await insertRow('quotation_line', {
    id: nextDocId('QTLN'),
    quotation_id: quotationId,
    sort_order: 1,
    kind: 'labor',
    billing_title_id: world.lookups.billingTitleId,
    grade_id: world.lookups.gradeIds[2],
    hour_class: 'regular',
    uom: 'hour',
    unit_rate: '2.7500',
  })
  await insertRow('quotation_line', {
    id: nextDocId('QTLN'),
    quotation_id: quotationId,
    sort_order: 2,
    kind: 'labor',
    billing_title_id: world.lookups.billingTitleId,
    grade_id: world.lookups.gradeIds[2],
    person_id: person.id,
    hour_class: 'regular',
    uom: 'hour',
    unit_rate: '3.2500',
  })
  return quotationId
}

describe('quotation-accept-preview — every row listed before any write (gate.md:33)', () => {
  it('lists a title/grade row AND a person row, and writes nothing', async () => {
    const world = await seedDocumentsWorld()
    const quotationId = await seedSentQuotation(world)
    const itemsBefore = await countRows('SELECT count(*) FROM price_list_item')

    const preview = await createQuotationService().acceptPreview(
      scopeContext(world.org),
      quotationId,
    )

    const titleRows = preview.price_list_rows_to_create.filter((row) => row.person_id === null)
    const personRows = preview.price_list_rows_to_create.filter((row) => row.person_id !== null)
    expect(titleRows.length, 'the title/grade line becomes a price_list_item row').toBeGreaterThan(0)
    expect(personRows.length, 'the person line becomes a person-specific row').toBe(1)
    expect(personRows[0]?.person_id).toBe(world.people[0]?.id)
    expect(preview.contract_action).toBe('amend_contract')

    expect(
      await countRows('SELECT count(*) FROM price_list_item'),
      'preview applies nothing',
    ).toBe(itemsBefore)
  })

  it('previews acceptance against a successor inherited list owned by its predecessor', async () => {
    const world = await seedDocumentsWorld()
    const predecessorListId = world.lookups.priceListId
    const { successor } = await createCommercialContractService().createSuccessor(
      world.org.commercialContractId,
      commercialContractSuccessorSchema.parse({
        effective_from: `${DOC_PERIOD}-01`,
        billable_default: false,
      }),
      writeContext(world.readerUserId, 'create successor for quotation preview'),
    )
    const { rows: pointerRows } = await ownerPool().query<{
      supersedes_commercial_contract_id: string
      price_list_id: string
      list_owner_id: string
    }>(
      `SELECT child.supersedes_commercial_contract_id, child.price_list_id,
              pointer.commercial_contract_id AS list_owner_id
         FROM commercial_contract child
         JOIN price_list pointer ON pointer.id = child.price_list_id
        WHERE child.id = $1`,
      [successor.id],
    )
    expect(pointerRows[0]).toEqual({
      supersedes_commercial_contract_id: world.org.commercialContractId,
      price_list_id: predecessorListId,
      list_owner_id: world.org.commercialContractId,
    })
    const quotationId = await seedSentQuotation(world, successor.id)

    const preview = await createQuotationService().acceptPreview(
      scopeContext(world.org),
      quotationId,
    )

    expect(preview.price_list_rows_to_create).toHaveLength(2)
    expect(preview.price_list_rows_to_create).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          price_list_id: predecessorListId,
          billing_title_id: world.lookups.billingTitleId,
          grade_id: world.lookups.gradeIds[2],
          person_id: null,
          action: 'amend',
        }),
        expect.objectContaining({ price_list_id: predecessorListId }),
      ]),
    )
  })

  it('accepts without evidence with 422 (0707 quotation_acceptance_complete) (RED — P7-T08)', async () => {
    const world = await seedDocumentsWorld()
    const quotationId = await seedSentQuotation(world)

    await expect(
      createQuotationService().accept(
        quotationId,
        { accepted_evidence_key: '', accepted_by_contact: 'مدير العميل' },
        writeContext(world.readerUserId, 'accept without evidence'),
      ),
    ).rejects.toMatchObject({ status: 422 })
  })
})

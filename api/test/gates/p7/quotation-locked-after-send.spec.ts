import { describe, expect, it } from 'vitest'
import { createQuotationService } from '../../../src/money/billing/index.js'
import {
  DOC_PERIOD,
  insertRow,
  nextDocId,
  seedDocumentsWorld,
  writeContext,
  type DocumentsWorld,
} from '../../fixtures/p7/documents-world.js'

/**
 * `api/test/gates/p7/quotation-locked-after-send.spec.ts` — the phase-7 gate row at
 * `docs/phases/phase-7-billing/gate.md:33` (owed by P7-T08):
 *
 *   > … a sent quotation rejects `update` → 409 (DS-59 on B-7).
 *
 * Spec §2.11: «`draft → sent → accepted | rejected | expired`; … Only drafts are editable
 * (locked state otherwise, DS-59).» A sent quotation is the client's document — editing it
 * after it left the building is a new quotation (supersede), never an in-place change.
 *
 * ## §2.5 A — the checks this file answers
 * - **Red for the right reason.** `createQuotationService().update(…)` throws
 *   `owedBy('QuotationService','P7-T08')`.
 * - **Negative control is reachable.** The spec also confirms a DRAFT is editable, so the
 *   409 is about the SENT status and not about `update` being absent.
 * - **Pins sourced.** gate.md:33, spec §2.11 (spec.md:360), DS-59.
 */

async function seedQuotation(world: DocumentsWorld, status: 'draft' | 'sent'): Promise<string> {
  const quotationId = nextDocId('QTNO')
  await insertRow('quotation', {
    id: quotationId,
    client_id: world.org.clientId,
    status,
    title_ar: 'عرض سعر صيانة',
    valid_from: `${DOC_PERIOD}-01`,
    prepared_by: world.readerUserId,
    ...(status === 'sent' ? { sent_at: new Date() } : {}),
    commercial_contract_id: world.org.commercialContractId,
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
  return quotationId
}

describe('quotation-locked-after-send — only drafts are editable (gate.md:33)', () => {
  it('rejects an update of a SENT quotation with 409 (RED — P7-T08)', async () => {
    const world = await seedDocumentsWorld()
    const quotationId = await seedQuotation(world, 'sent')

    await expect(
      createQuotationService().update(
        quotationId,
        {
          client_id: world.org.clientId,
          title_ar: 'عرض سعر معدّل',
          valid_from: `${DOC_PERIOD}-01`,
          lines: [
            {
              kind: 'labor',
              billing_title_id: world.lookups.billingTitleId,
              grade_id: world.lookups.gradeIds[2],
              hour_class: 'regular',
              uom: 'hour',
              unit_rate: '2.9000',
            },
          ],
        },
        writeContext(world.readerUserId, 'edit after send'),
      ),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('still allows a DRAFT quotation to be edited (the control for the 409)', async () => {
    const world = await seedDocumentsWorld()
    const quotationId = await seedQuotation(world, 'draft')

    const updated = await createQuotationService().update(
      quotationId,
      {
        client_id: world.org.clientId,
        title_ar: 'عرض سعر معدّل',
        valid_from: `${DOC_PERIOD}-01`,
        lines: [
          {
            kind: 'labor',
            billing_title_id: world.lookups.billingTitleId,
            grade_id: world.lookups.gradeIds[2],
            hour_class: 'regular',
            uom: 'hour',
            unit_rate: '2.9000',
          },
        ],
      },
      writeContext(world.readerUserId, 'edit a draft'),
    )
    expect(updated.quotation.status).toBe('draft')
  })
})

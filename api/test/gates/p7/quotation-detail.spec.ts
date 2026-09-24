import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DOC_PERIOD, insertRow, nextDocId, seedDocumentsWorld } from '../../fixtures/p7/documents-world.js'
import { seedSecondLegalEntity, type SecondLegalEntity, createTestApp, type TestApp } from '../../support/app.js'

async function seedQuotation(world: Awaited<ReturnType<typeof seedDocumentsWorld>>): Promise<string> {
  const quotationId = nextDocId('QTNO')
  await insertRow('quotation', {
    id: quotationId,
    client_id: world.org.clientId,
    status: 'draft',
    title_ar: 'عرض سعر للتفصيل',
    valid_from: `${DOC_PERIOD}-01`,
    prepared_by: world.readerUserId,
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
    unit_rate: '3.1250',
  })
  return quotationId
}

describe('GET /api/quotations/{id} (R-33)', () => {
  let app: TestApp
  let secondEntity: SecondLegalEntity | undefined

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
    await secondEntity?.cleanup()
  })

  it('returns the quotation with its live lines', async () => {
    const world = await seedDocumentsWorld()
    const quotationId = await seedQuotation(world)
    const { agent } = await app.asStaffWith(['billing.quotation.view'])

    const response = await agent.get(`/api/quotations/${quotationId}`)
    expect(response.status, response.text).toBe(200)
    expect(response.body).toMatchObject({
      quotation: { id: quotationId, title_ar: 'عرض سعر للتفصيل' },
      lines: [{ quotation_id: quotationId, unit_rate: '3.1250' }],
    })
  })

  it('returns 404 when the quotation belongs to another legal entity', async () => {
    const world = await seedDocumentsWorld()
    const quotationId = await seedQuotation(world)
    secondEntity ??= await seedSecondLegalEntity()
    const { agent } = await app.asStaffOf(secondEntity.id)

    const response = await agent.get(`/api/quotations/${quotationId}`)
    expect(response.status, response.text).toBe(404)
  })

  it('requires billing.quotation.view', async () => {
    const world = await seedDocumentsWorld()
    const quotationId = await seedQuotation(world)
    const { agent } = await app.asStaffWith(['billing.billing_line.read'])

    const response = await agent.get(`/api/quotations/${quotationId}`)
    expect(response.status, response.text).toBe(403)
  })
})

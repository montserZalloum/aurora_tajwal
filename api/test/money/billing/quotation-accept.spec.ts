import { DOMAIN_ERROR_CODES, DomainError, clonePriceListSchema, updatePriceListSchema } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createPriceListService } from '../../../src/kernel/org/index.js'
import { createQuotationService } from '../../../src/money/billing/index.js'
import {
  DOC_PERIOD,
  insertRow,
  nextDocId,
  seedDocumentsWorld,
  writeContext,
  type DocumentsWorld,
} from '../../fixtures/p7/documents-world.js'
import { ownerPool } from '../../setup.js'

const SOURCE_VALID_FROM = '2026-01-01'
const SOURCE_VALID_TO = '2026-12-31'
const ACCEPT_VALID_FROM = `${DOC_PERIOD}-01`

async function seedSentQuotation(
  world: DocumentsWorld,
  options: { clientId?: string; commercialContractId?: string } = {},
): Promise<string> {
  const quotationId = nextDocId('QTAC')
  await insertRow('quotation', {
    id: quotationId,
    client_id: options.clientId ?? world.org.clientId,
    status: 'sent',
    title_ar: 'عرض سعر للاختبار',
    valid_from: ACCEPT_VALID_FROM,
    prepared_by: world.readerUserId,
    sent_at: new Date(),
    ...(options.commercialContractId === undefined
      ? {}
      : { commercial_contract_id: options.commercialContractId }),
  })
  await insertRow('quotation_line', {
    id: nextDocId('QTLAC'),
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

async function quoteStatus(quotationId: string): Promise<string> {
  const { rows } = await ownerPool().query<{ status: string }>(
    'SELECT status FROM quotation WHERE id = $1',
    [quotationId],
  )
  return rows[0]?.status ?? ''
}

async function expectDomainStatus(attempt: Promise<unknown>, status: number): Promise<DomainError> {
  try {
    await attempt
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError)
    expect((error as DomainError).status).toBe(status)
    return error as DomainError
  }
  throw new Error(`expected a DomainError with status ${status}`)
}

describe('quotation acceptance Delta 2 — R-24 dated versions and A-4 activation', () => {
  it('creates an active successor, supersedes its source, and leaves exactly one version on each side of the boundary', async () => {
    const world = await seedDocumentsWorld()
    await ownerPool().query(
      `UPDATE price_list
          SET valid_from = $2::date, valid_to = $3::date, status = 'active'
        WHERE id = $1`,
      [world.lookups.priceListId, SOURCE_VALID_FROM, SOURCE_VALID_TO],
    )
    const quotationId = await seedSentQuotation(world, {
      commercialContractId: world.org.commercialContractId,
    })

    const accepted = await createQuotationService().accept(
      quotationId,
      { accepted_evidence_key: 'objects/signed-quotation.pdf', accepted_by_contact: 'مدير العميل' },
      writeContext(world.readerUserId, 'accept signed quotation'),
    )

    expect(accepted.quotation.status).toBe('accepted')
    const { rows: versions } = await ownerPool().query<{
      id: string
      status: string
      valid_from: string
      valid_to: string | null
      cloned_from_id: string | null
    }>(
      `SELECT id, status, valid_from::text AS valid_from, valid_to::text AS valid_to, cloned_from_id
         FROM price_list
        WHERE commercial_contract_id = $1
        ORDER BY valid_from, id`,
      [world.org.commercialContractId],
    )
    expect(versions).toHaveLength(2)
    const source = versions.find((row) => row.valid_from === SOURCE_VALID_FROM)
    const successor = versions.find((row) => row.valid_from === ACCEPT_VALID_FROM)
    expect(source).toMatchObject({ status: 'superseded', valid_to: ACCEPT_VALID_FROM })
    expect(successor).toMatchObject({
      status: 'active',
      valid_to: SOURCE_VALID_TO,
      cloned_from_id: source?.id,
    })

    const { rows: onBoundary } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM price_list
        WHERE commercial_contract_id = $1
          AND status <> 'draft'
          AND valid_from <= $2::date
          AND (valid_to IS NULL OR $2::date < valid_to)`,
      [world.org.commercialContractId, ACCEPT_VALID_FROM],
    )
    const { rows: beforeBoundary } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM price_list
        WHERE commercial_contract_id = $1
          AND status <> 'draft'
          AND valid_from <= ($2::date - INTERVAL '1 day')::date
          AND (valid_to IS NULL OR ($2::date - INTERVAL '1 day')::date < valid_to)`,
      [world.org.commercialContractId, ACCEPT_VALID_FROM],
    )
    expect(onBoundary[0]?.count).toBe('1')
    expect(beforeBoundary[0]?.count).toBe('1')
  })

  it('refuses an unnamed quotation when two client contracts are in force with 422', async () => {
    const world = await seedDocumentsWorld()
    const secondContractId = nextDocId('CMCAC')
    await insertRow('commercial_contract', {
      id: secondContractId,
      client_id: world.org.clientId,
      series_id: secondContractId,
      contract_number: 'CMC-SECOND',
      valid_from: SOURCE_VALID_FROM,
      status: 'active',
    })
    const quotationId = await seedSentQuotation(world)

    const error = await expectDomainStatus(
      createQuotationService().accept(
        quotationId,
        { accepted_evidence_key: 'objects/signed-quotation.pdf', accepted_by_contact: 'مدير العميل' },
        writeContext(world.readerUserId, 'accept with ambiguous contract'),
      ),
      422,
    )

    expect(error.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    expect(error.details.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ contract_ids: expect.arrayContaining([world.org.commercialContractId, secondContractId]) }),
      ]),
    )
    expect(await quoteStatus(quotationId)).toBe('sent')
  })

  it('uses the named in-force contract when a client has two contracts', async () => {
    const world = await seedDocumentsWorld()
    const secondContractId = nextDocId('CMCAC')
    const secondPriceListId = nextDocId('PLCAC')
    await insertRow('commercial_contract', {
      id: secondContractId,
      legal_entity_id: world.org.legalEntityId,
      client_id: world.org.clientId,
      series_id: secondContractId,
      contract_number: 'CMC-SECOND-NAMED',
      valid_from: SOURCE_VALID_FROM,
      status: 'active',
      created_by: world.readerUserId,
    })
    await insertRow('price_list', {
      id: secondPriceListId,
      series_id: secondPriceListId,
      legal_entity_id: world.org.legalEntityId,
      commercial_contract_id: secondContractId,
      name_ar: 'قائمة الأسعار الثانية',
      valid_from: SOURCE_VALID_FROM,
      status: 'active',
      created_by: world.readerUserId,
    })
    await ownerPool().query('UPDATE commercial_contract SET price_list_id = $2 WHERE id = $1', [
      secondContractId,
      secondPriceListId,
    ])
    const quotationId = await seedSentQuotation(world, { commercialContractId: secondContractId })

    const accepted = await createQuotationService().accept(
      quotationId,
      { accepted_evidence_key: 'objects/signed-quotation.pdf', accepted_by_contact: 'مدير العميل' },
      writeContext(world.readerUserId, 'accept named contract quotation'),
    )

    expect(accepted.quotation.status).toBe('accepted')
    const { rows } = await ownerPool().query<{
      id: string
      cloned_from_id: string | null
      commercial_contract_id: string
      status: string
    }>(
      `SELECT id, cloned_from_id, commercial_contract_id, status
         FROM price_list
        WHERE commercial_contract_id = $1
          AND id <> $2`,
      [secondContractId, secondPriceListId],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      cloned_from_id: secondPriceListId,
      commercial_contract_id: secondContractId,
      status: 'active',
    })
  })

  it('rejects a named contract belonging to another client with 422', async () => {
    const world = await seedDocumentsWorld()
    const otherClientId = nextDocId('COTAC')
    const otherContractId = nextDocId('CMOAC')
    await insertRow('client', {
      id: otherClientId,
      legal_entity_id: world.org.legalEntityId,
      code: 'CST-OTHER-QUOTATION',
      name_ar: 'عميل آخر للعرض',
      status: 'active',
      created_by: world.readerUserId,
    })
    await insertRow('commercial_contract', {
      id: otherContractId,
      legal_entity_id: world.org.legalEntityId,
      client_id: otherClientId,
      series_id: otherContractId,
      contract_number: 'CMC-OTHER-QUOTATION',
      valid_from: SOURCE_VALID_FROM,
      status: 'active',
      created_by: world.readerUserId,
    })
    const quotationId = await seedSentQuotation(world, { commercialContractId: otherContractId })

    const error = await expectDomainStatus(
      createQuotationService().accept(
        quotationId,
        { accepted_evidence_key: 'objects/signed-quotation.pdf', accepted_by_contact: 'مدير العميل' },
        writeContext(world.readerUserId, 'accept another client contract'),
      ),
      422,
    )

    expect(error.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    expect(error.details.fields).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'contract_not_in_force' })]),
    )
    expect(await quoteStatus(quotationId)).toBe('sent')
  })

  it('refuses acceptance for a client with no contract at 409 and leaves the quotation sent', async () => {
    const world = await seedDocumentsWorld()
    const clientId = nextDocId('CNEWAC')
    await insertRow('client', {
      id: clientId,
      code: 'CST-NOCONTRACT',
      name_ar: 'عميل بلا عقد',
      status: 'active',
      created_by: world.readerUserId,
    })
    const quotationId = await seedSentQuotation(world, { clientId })

    const error = await expectDomainStatus(
      createQuotationService().accept(
        quotationId,
        { accepted_evidence_key: 'objects/signed-quotation.pdf', accepted_by_contact: 'مدير العميل' },
        writeContext(world.readerUserId, 'accept without commercial contract'),
      ),
      409,
    )

    expect(error.code).toBe(DOMAIN_ERROR_CODES.ValidationFailed)
    expect(error.message).toContain('A-1')
    expect(await quoteStatus(quotationId)).toBe('sent')
  })

  it('closes the source when A-4 activates a clone', async () => {
    const world = await seedDocumentsWorld()
    await ownerPool().query(
      `UPDATE price_list
          SET valid_from = $2::date, status = 'active'
        WHERE id = $1`,
      [world.lookups.priceListId, SOURCE_VALID_FROM],
    )
    const service = createPriceListService()
    const clone = await service.clone(
      world.lookups.priceListId,
      clonePriceListSchema.parse({ valid_from: ACCEPT_VALID_FROM }),
      writeContext(world.readerUserId, 'activate cloned price list'),
    )

    const activated = await service.update(
      clone.id,
      updatePriceListSchema.parse({
        name_ar: clone.name_ar,
        valid_from: ACCEPT_VALID_FROM,
        valid_to: null,
        status: 'active',
      }),
      writeContext(world.readerUserId, 'activate cloned price list'),
    )

    expect(activated.status).toBe('active')
    const { rows } = await ownerPool().query<{ status: string; valid_to: string | null }>(
      'SELECT status, valid_to::text AS valid_to FROM price_list WHERE id = $1',
      [world.lookups.priceListId],
    )
    expect(rows[0]).toEqual({ status: 'superseded', valid_to: ACCEPT_VALID_FROM })
  })

  it('refuses quotation acceptance when its active version overlaps a later live series version', async () => {
    const world = await seedDocumentsWorld()
    await ownerPool().query(
      `UPDATE price_list
          SET valid_from = $2::date, valid_to = $3::date, status = 'active'
        WHERE id = $1`,
      [world.lookups.priceListId, SOURCE_VALID_FROM, SOURCE_VALID_TO],
    )
    const laterId = nextDocId('PLQALATER')
    await ownerPool().query(
      `INSERT INTO price_list
         (id, series_id, legal_entity_id, commercial_contract_id, name_ar, valid_from, status, created_by)
       SELECT $1, series_id, legal_entity_id, commercial_contract_id, 'إصدار لاحق', '2026-08-01', 'active', $3
         FROM price_list WHERE id = $2`,
      [laterId, world.lookups.priceListId, world.readerUserId],
    )
    const quotationId = await seedSentQuotation(world, {
      commercialContractId: world.org.commercialContractId,
    })

    const error = await expectDomainStatus(
      createQuotationService().accept(
        quotationId,
        { accepted_evidence_key: 'objects/signed-quotation.pdf', accepted_by_contact: 'مدير العميل' },
        writeContext(world.readerUserId, 'accept overlapping quotation version'),
      ),
      409,
    )

    expect(error.messageAr).toContain('تتداخل')
    expect(await quoteStatus(quotationId)).toBe('sent')
    const { rows } = await ownerPool().query<{ id: string; status: string; valid_to: string | null }>(
      'SELECT id, status, valid_to::text AS valid_to FROM price_list WHERE id = ANY($1::text[]) ORDER BY id',
      [[world.lookups.priceListId, laterId]],
    )
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.id === world.lookups.priceListId)).toMatchObject({
      status: 'active',
      valid_to: SOURCE_VALID_TO,
    })
    expect(rows.find((row) => row.id === laterId)).toMatchObject({ status: 'active', valid_to: null })
  })
})

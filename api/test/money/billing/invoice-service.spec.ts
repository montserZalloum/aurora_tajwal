import { describe, expect, it } from 'vitest'
import { today } from '../../../src/platform/time.js'
import { createInvoiceService } from '../../../src/money/billing/index.js'
import { InvoiceController } from '../../../src/money/billing/invoices/controller.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import type { HttpRequest } from '../../../src/platform/http/http-request.js'
import { ownerPool } from '../../setup.js'
import {
  DOC_NEXT_PERIOD,
  DOC_PERIOD,
  addAttendanceDay,
  seedBillingReason,
  seedDocumentsWorld,
  writeContext,
  scopeContext,
  type DocumentsWorld,
} from '../../fixtures/p7/documents-world.js'

const HOUR = 3600

async function worldWithOneLine(): Promise<DocumentsWorld> {
  const world = await seedDocumentsWorld({ names: ['ماهر كفنيّ'] })
  const person = world.people[0]
  if (!person) throw new Error('invoice-service: the fixture seeded no person')
  await addAttendanceDay(world, person.id, `${DOC_PERIOD}-01`, [
    { hour_class: 'regular', seconds: 8 * HOUR },
  ])
  return world
}

async function issueInvoice(world: DocumentsWorld, period = DOC_PERIOD, entryDate = `${DOC_PERIOD}-01`) {
  const person = world.people[0]
  if (!person) throw new Error('invoice-service: the fixture seeded no person')
  if (period !== DOC_PERIOD) {
    await addAttendanceDay(world, person.id, entryDate, [
      { hour_class: 'regular', seconds: 8 * HOUR },
    ])
  }
  const service = createInvoiceService()
  const ctx = writeContext(world.readerUserId)
  const draft = await service.createDraft({
    commercial_contract_id: world.org.commercialContractId,
    work_package_id: world.org.workPackageId,
    period,
  }, ctx)
  return service.issue(draft.invoice.id, {}, ctx)
}

function requestFor(ctx: ScopeContext): HttpRequest {
  return {
    method: 'GET',
    originalUrl: '/api/invoices',
    headers: {},
    scopeContext: ctx,
    requestId: 'invoice-service-scope-regression',
    traceId: 'invoice-service-scope-regression',
    ip: '127.0.0.1',
  }
}

describe('InvoiceService Delta 1 regressions', () => {
  it('C1: line_row_count is the summed source billing-line count', async () => {
    const world = await seedDocumentsWorld({ names: ['ماهر كفنيّ', 'سمير محمد'] })
    const [first, second] = world.people
    if (!first || !second) throw new Error('invoice-service: fixture seeded too few persons')
    await addAttendanceDay(world, first.id, `${DOC_PERIOD}-01`, [
      { hour_class: 'regular', seconds: 8 * HOUR },
      { hour_class: 'overtime', seconds: 2 * HOUR },
    ])
    await addAttendanceDay(world, second.id, `${DOC_PERIOD}-02`, [
      { hour_class: 'regular', seconds: 8 * HOUR },
    ])

    const preview = await createInvoiceService().preview({
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_PERIOD,
    }, scopeContext(world.org))

    expect(preview.lines).toHaveLength(2)
    expect(preview.line_row_count).toBe(
      preview.lines.reduce((count, line) => count + line.source_line_count, 0),
    )
    expect(preview.line_row_count).toBe(3)
  })

  it('C2: a contract starting on the 15th still overlaps and invoices its month', async () => {
    const world = await seedDocumentsWorld({ names: ['ماهر كفنيّ'] })
    const person = world.people[0]
    if (!person) throw new Error('invoice-service: fixture seeded no person')
    await ownerPool().query(
      'UPDATE commercial_contract SET valid_from = $2::date WHERE id = $1',
      [world.org.commercialContractId, '2026-07-15'],
    )
    await addAttendanceDay(world, person.id, '2026-07-20', [
      { hour_class: 'regular', seconds: 8 * HOUR },
    ])

    const preview = await createInvoiceService().preview({
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_PERIOD,
    }, scopeContext(world.org))

    expect(preview.line_row_count).toBe(1)
    expect(preview.lines[0]?.quantity_seconds).toBe(8 * HOUR)
  })

  it('C3: issue refuses a stale draft before consuming a number or stamping lines', async () => {
    const world = await worldWithOneLine()
    const service = createInvoiceService()
    const ctx = writeContext(world.readerUserId)
    const draft = await service.createDraft({
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_PERIOD,
    }, ctx)
    const before = draft.lines[0]?.amount
    await ownerPool().query(
      "UPDATE commercial_contract SET tax_rate = '0.1700' WHERE id = $1",
      [world.org.commercialContractId],
    )

    await expect(service.issue(draft.invoice.id, {}, ctx)).rejects.toMatchObject({
      status: 409,
      message: 'draft is stale — regenerate it',
    })
    expect((await ownerPool().query<{ status: string; number: string | null }>(
      'SELECT status, number FROM invoice WHERE id = $1',
      [draft.invoice.id],
    )).rows[0]).toEqual({ status: 'draft', number: null })
    expect((await ownerPool().query<{ status: string; invoice_id: string | null }>(
      'SELECT status, invoice_id FROM billing_line WHERE commercial_contract_id = $1 AND period_of_work = $2',
      [world.org.commercialContractId, DOC_PERIOD],
    )).rows[0]).toEqual({ status: 'draft', invoice_id: null })
    expect((await ownerPool().query<{ amount: string }>(
      'SELECT amount::text AS amount FROM invoice_line WHERE invoice_id = $1 AND voided_at IS NULL',
      [draft.invoice.id],
    )).rows[0]?.amount).toBe(before)
  })

  it('C4: a supersede re-bill in July is not picked up by an August draft', async () => {
    const world = await worldWithOneLine()
    const original = await issueInvoice(world)
    const reasonCodeId = await seedBillingReason('SUPERSEDE-NEXT-PERIOD')
    const service = createInvoiceService()
    const request = await service.supersede(
      original.invoice.id,
      { reason_code_id: reasonCodeId },
      writeContext(world.readerUserId, 'request supersede'),
    )
    const result = await service.approveSupersede(
      original.invoice.id,
      {},
      writeContext(world.approverUserId, 'approve supersede'),
    )
    expect(result.credit_note.id).toBe(request.credit_note.id)
    expect(await ownerPool().query<{ count: string }>(
      "SELECT count(*)::text AS count FROM billing_line WHERE credit_note_id IS NULL AND source_kind = 'adjustment' AND period_of_work = $1",
      [DOC_PERIOD],
    ).then(({ rows }) => rows[0]?.count)).toBe('1')

    await expect(service.createDraft({
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_NEXT_PERIOD,
    }, writeContext(world.readerUserId))
    ).rejects.toMatchObject({
      status: 409,
      message: 'nothing to invoice for this scope and period',
    })
    expect(await ownerPool().query<{ count: string }>(
      "SELECT count(*)::text AS count FROM billing_line " +
        "WHERE source_kind = 'adjustment' AND credit_note_id IS NULL AND invoice_id IS NULL " +
        "AND status = 'draft' AND period_of_work = $1",
      [DOC_NEXT_PERIOD],
    ).then(({ rows }) => rows[0]?.count)).toBe('0')
  })

  it('N1: an entity-wide principal can get and issue; another-client scope gets 404', async () => {
    const world = await worldWithOneLine()
    const service = createInvoiceService()
    const draft = await service.createDraft({
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_PERIOD,
    }, writeContext(world.readerUserId))
    const base = scopeContext(world.org)
    const entityWide: ScopeContext = {
      ...base,
      principal: { ...base.principal, userAccountId: world.readerUserId },
      scopes: [{ kind: 'legal_entity', ref: world.org.legalEntityId }],
    }
    const controller = new InvoiceController()

    const visible = await controller.get(draft.invoice.id, requestFor(entityWide))
    expect(visible.invoice.id).toBe(draft.invoice.id)
    const issued = await controller.issue(draft.invoice.id, {}, requestFor(entityWide))
    expect(issued.invoice.status).toBe('issued')

    const anotherClient: ScopeContext = {
      ...base,
      scopes: [
        { kind: 'legal_entity', ref: world.org.legalEntityId },
        { kind: 'client', ref: 'CLIENT-OTHER' },
      ],
    }
    await expect(controller.get(draft.invoice.id, requestFor(anotherClient))).rejects.toMatchObject({
      status: 404,
    })
  })

  it('D1: whole-contract and per-package live drafts cannot overlap in a period', async () => {
    const world = await worldWithOneLine()
    const service = createInvoiceService()
    const ctx = writeContext(world.readerUserId)
    const packageDraft = await service.createDraft({
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_PERIOD,
    }, ctx)
    await expect(service.createDraft({
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: null,
      period: DOC_PERIOD,
    }, ctx)).rejects.toMatchObject({ status: 409 })

    const cancelReason = await seedBillingReason('CANCEL-SCOPE')
    await service.cancel(packageDraft.invoice.id, { reason_code_id: cancelReason }, ctx)
    await service.createDraft({
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: null,
      period: DOC_PERIOD,
    }, ctx)
    await expect(service.createDraft({
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_PERIOD,
    }, ctx)).rejects.toMatchObject({ status: 409 })
  })

  it('D5: invoice and credit-note numbers use the current Asia/Amman issue year', async () => {
    const world = await worldWithOneLine()
    const issuePeriod = today().startsWith('2026') ? '2027-01' : DOC_PERIOD
    const issued = await issueInvoice(world, issuePeriod, `${issuePeriod}-02`)
    const year = today().slice(0, 4)
    expect(issued.invoice.number).toMatch(new RegExp(`^INV-${year}-\\d{4}$`))

    const reasonCodeId = await seedBillingReason('SUPERSEDE-YEAR')
    const service = createInvoiceService()
    await service.supersede(
      issued.invoice.id,
      { reason_code_id: reasonCodeId },
      writeContext(world.readerUserId, 'request supersede'),
    )
    const result = await service.approveSupersede(
      issued.invoice.id,
      {},
      writeContext(world.approverUserId, 'approve supersede'),
    )
    expect(result.credit_note.number).toMatch(new RegExp(`^CN-${year}-\\d{4}$`))
  })
})

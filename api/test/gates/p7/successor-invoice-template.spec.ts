import { commercialContractSuccessorSchema, invoiceTemplateLayoutSchema } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'
import { createCommercialContractService } from '../../../src/kernel/org/index.js'
import { createInvoiceService } from '../../../src/money/billing/index.js'
import { createInvoiceTemplateService } from '../../../src/money/billing/invoices.factories.js'
import { DOC_PERIOD, addAttendanceDay, nextDocId, seedDocumentsWorld, type DocumentsWorld, writeContext } from '../../fixtures/p7/documents-world.js'
import { seedOrgFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const DAY = 3600
const TEMPLATE_LAYOUT = '{}'

type TemplateListBody = { rows: { id: string; commercial_contract_id: string | null }[] }

async function seedTemplate(
  world: DocumentsWorld,
  ownerContractId: string | null,
  name: string,
  legalEntityId = world.org.legalEntityId,
  layout = TEMPLATE_LAYOUT,
  seriesId = nextDocId('ITS'),
  validFrom = '2026-01-01',
  validTo: string | null = null,
): Promise<string> {
  const id = nextDocId('ITPL')
  await ownerPool().query(
    `INSERT INTO invoice_template_series (id, legal_entity_id, commercial_contract_id)
     VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING`,
    [seriesId, legalEntityId, ownerContractId],
  )
  await ownerPool().query(
    `INSERT INTO invoice_template
       (id, legal_entity_id, series_id, name_ar, commercial_contract_id, layout, valid_from, valid_to, created_by)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::date, $8::date, 'successor-template-spec')`,
    [id, legalEntityId, seriesId, name, ownerContractId, layout, validFrom, validTo],
  )
  return id
}

async function createSuccessor(
  world: DocumentsWorld,
  predecessorId: string,
  effectiveFrom: string,
) {
  return createCommercialContractService().createSuccessor(
    predecessorId,
    commercialContractSuccessorSchema.parse({
      effective_from: effectiveFrom,
      billable_default: false,
    }),
    writeContext(world.readerUserId, 'successor invoice template fixture'),
  )
}

async function seedSuccessorWorkPackage(world: DocumentsWorld, contractId: string): Promise<string> {
  const id = nextDocId('WPKT')
  await ownerPool().query(
    `INSERT INTO work_package
       (id, legal_entity_id, client_id, commercial_contract_id, po_number, name,
        valid_from, status, budget, created_by)
     VALUES ($1, $2, $3, $4, 'PO-TPL-SUCCESSOR', 'حزمة successor', $5::date,
             'active', 50000.0000, 'successor-template-spec')`,
    [id, world.org.legalEntityId, world.org.clientId, contractId, `${DOC_PERIOD}-01`],
  )
  return id
}

async function staffAgent(app: TestApp): Promise<Agent> {
  return (await app.asStaff()).agent
}

describe('successor invoice template — QA R04-E-009', () => {
  let app: TestApp | undefined

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  it('lists and issues with the inherited template the preview resolved for the successor', async () => {
    const world = await seedDocumentsWorld()
    const templateId = await seedTemplate(
      world,
      world.org.commercialContractId,
      'قالب العقد السابق',
      world.org.legalEntityId,
      '{"grouping":"by_title"}',
    )
    const sharedTemplateId = await seedTemplate(world, null, 'قالب الشركة')
    await ownerPool().query('UPDATE commercial_contract SET invoice_template_id = $2 WHERE id = $1', [
      world.org.commercialContractId,
      templateId,
    ])

    const { successor } = await createSuccessor(
      world,
      world.org.commercialContractId,
      `${DOC_PERIOD}-01`,
    )
    const successorWorkPackageId = await seedSuccessorWorkPackage(world, successor.id)
    const successorWorld: DocumentsWorld = {
      ...world,
      org: {
        ...world.org,
        commercialContractId: successor.id,
        workPackageId: successorWorkPackageId,
      },
    }
    const person = world.people[0]
    if (!person) throw new Error('successor-invoice-template: fixture seeded no person')
    await addAttendanceDay(successorWorld, person.id, `${DOC_PERIOD}-02`, [
      { hour_class: 'regular', seconds: 8 * DAY },
      { hour_class: 'overtime', seconds: 2 * DAY },
    ])

    app = await createTestApp()
    const agent = await staffAgent(app)
    const listed = await agent.get('/api/invoice-templates').query({ contract: successor.id })
    expect(listed.status, listed.text).toBe(200)
    const templates = listed.body as TemplateListBody
    expect(templates.rows.map((row) => row.id)).toContain(templateId)
    expect(templates.rows.map((row) => row.id)).toContain(sharedTemplateId)
    expect(templates.rows.find((row) => row.id === templateId)?.commercial_contract_id).toBe(
      world.org.commercialContractId,
    )

    // B-2 selects the inherited row from this list and sends its id with preview and draft.
    const selectedTemplate = templates.rows.find((row) => row.id === successor.invoice_template_id)
    if (!selectedTemplate) throw new Error('the successor template is missing from the B-2 options')
    expect(selectedTemplate.id).toBe(templateId)
    const request = {
      commercial_contract_id: successor.id,
      work_package_id: successorWorkPackageId,
      period: DOC_PERIOD,
      template_id: selectedTemplate.id,
    }
    const previewResponse = await agent.post('/api/invoices/preview').send(request)
    expect(previewResponse.status, previewResponse.text).toBe(201)
    // Preview has no template_id field: the inherited template's by_title layout sorts the
    // cheaper regular row before overtime; the default by_title_and_class layout sorts by class.
    expect(previewResponse.body.blockers).toEqual([])
    expect(previewResponse.body.lines.map((line: { hour_class: string | null }) => line.hour_class)).toEqual([
      'regular',
      'overtime',
    ])

    // With no client-selected template, the contract pointer resolves through the same chain.
    const defaultPreview = await createInvoiceService().preview(
      {
        commercial_contract_id: successor.id,
        work_package_id: successorWorkPackageId,
        period: DOC_PERIOD,
      },
      {
        ...worldScope(world),
        asOf: DOC_PERIOD,
      },
    )
    expect(defaultPreview.lines.map((line) => line.hour_class)).toEqual(['regular', 'overtime'])

    const draftResponse = await agent.post('/api/invoices').send(request)
    expect(draftResponse.status, draftResponse.text).toBe(201)
    expect(draftResponse.body.invoice.template_id).toBe(templateId)
    const invoiceId = draftResponse.body.invoice.id as string
    const stored = await ownerPool().query<{ template_id: string | null }>(
      'SELECT template_id FROM invoice WHERE id = $1',
      [invoiceId],
    )
    expect(stored.rows[0]?.template_id).toBe(templateId)

    const issueResponse = await agent.post(`/api/invoices/${invoiceId}/issue`).send({})
    expect(issueResponse.status, issueResponse.text).toBe(201)
    expect(issueResponse.body.invoice.status).toBe('issued')
    expect(issueResponse.body.invoice.number).toMatch(/^INV-\d{4}-\d{4}$/)
    expect(issueResponse.body.invoice.number).not.toBeNull()
    expect(issueResponse.body.invoice.issued_snapshot.template_id).toBe(templateId)
  })

  it('resolves a template inherited through two predecessor links', async () => {
    const world = await seedDocumentsWorld()
    const templateId = await seedTemplate(world, world.org.commercialContractId, 'قالب السلسلة')
    await ownerPool().query('UPDATE commercial_contract SET invoice_template_id = $2 WHERE id = $1', [
      world.org.commercialContractId,
      templateId,
    ])
    const { successor: first } = await createSuccessor(
      world,
      world.org.commercialContractId,
      '2026-06-01',
    )
    const { successor: second } = await createSuccessor(world, first.id, `${DOC_PERIOD}-01`)
    const secondWorkPackageId = await seedSuccessorWorkPackage(world, second.id)
    const secondWorld: DocumentsWorld = {
      ...world,
      org: {
        ...world.org,
        commercialContractId: second.id,
        workPackageId: secondWorkPackageId,
      },
    }
    const person = world.people[0]
    if (!person) throw new Error('successor-invoice-template: fixture seeded no person')
    await addAttendanceDay(secondWorld, person.id, `${DOC_PERIOD}-02`, [
      { hour_class: 'regular', seconds: 8 * DAY },
    ])

    const draft = await createInvoiceService().createDraft(
      {
        commercial_contract_id: second.id,
        work_package_id: secondWorkPackageId,
        period: DOC_PERIOD,
      },
      writeContext(world.readerUserId),
    )

    expect(draft.invoice.template_id).toBe(templateId)
  })

  it('uses the series version in force on the invoice period first day through the real draft route', async () => {
    const world = await seedDocumentsWorld()
    const person = world.people[0]
    if (!person) throw new Error('successor-invoice-template: fixture seeded no person')
    await addAttendanceDay(world, person.id, `${DOC_PERIOD}-02`, [
      { hour_class: 'regular', seconds: 8 * DAY },
    ])
    const seriesId = nextDocId('ITS-SUCCESSOR')
    const templateV1 = await seedTemplate(
      world,
      world.org.commercialContractId,
      'قالب الإصدار الأول',
      world.org.legalEntityId,
      '{"footer_text":"الإصدار الأول"}',
      seriesId,
      '2026-01-01',
      `${DOC_PERIOD}-01`,
    )
    const templateV2 = await seedTemplate(
      world,
      world.org.commercialContractId,
      'قالب الإصدار الثاني',
      world.org.legalEntityId,
      '{"footer_text":"الإصدار الثاني"}',
      seriesId,
      `${DOC_PERIOD}-01`,
    )
    await ownerPool().query('UPDATE commercial_contract SET invoice_template_id = $2 WHERE id = $1', [
      world.org.commercialContractId,
      templateV1,
    ])

    app = await createTestApp()
    const agent = await staffAgent(app)
    const draft = await agent.post('/api/invoices').send({
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_PERIOD,
    })
    expect(draft.status, draft.text).toBe(201)
    expect(draft.body.invoice.template_id).toBe(templateV2)

    const issued = await agent.post(`/api/invoices/${draft.body.invoice.id}/issue`).send({})
    expect(issued.status, issued.text).toBe(201)
    expect(issued.body.invoice.issued_snapshot.template_layout.footer_text).toBe('الإصدار الثاني')
  })

  it('uses the earliest overlapping series version when the contract starts mid-month', async () => {
    const world = await seedDocumentsWorld()
    const contractStart = `${DOC_PERIOD}-15`
    const person = world.people[0]
    if (!person) throw new Error('successor-invoice-template: fixture seeded no person')
    await ownerPool().query('UPDATE commercial_contract SET valid_from = $2::date WHERE id = $1', [
      world.org.commercialContractId,
      contractStart,
    ])
    await ownerPool().query('UPDATE work_package SET valid_from = $2::date WHERE id = $1', [
      world.org.workPackageId,
      contractStart,
    ])
    await addAttendanceDay(world, person.id, `${DOC_PERIOD}-16`, [
      { hour_class: 'regular', seconds: 8 * DAY },
    ])
    const templateId = await seedTemplate(
      world,
      world.org.commercialContractId,
      'قالب يبدأ مع العقد',
      world.org.legalEntityId,
      '{"footer_text":"قالب منتصف الشهر"}',
      nextDocId('ITS-MIDMONTH'),
      contractStart,
    )
    await ownerPool().query('UPDATE commercial_contract SET invoice_template_id = $2 WHERE id = $1', [
      world.org.commercialContractId,
      templateId,
    ])

    app = await createTestApp()
    const agent = await staffAgent(app)
    const draft = await agent.post('/api/invoices').send({
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: DOC_PERIOD,
    })
    expect(draft.status, draft.text).toBe(201)
    expect(draft.body.invoice.template_id).toBe(templateId)

    const issued = await agent.post(`/api/invoices/${draft.body.invoice.id}/issue`).send({})
    expect(issued.status, issued.text).toBe(201)
    expect(issued.body.invoice.issued_snapshot.template_id).toBe(templateId)
    expect(issued.body.invoice.issued_snapshot.template_layout.footer_text).toBe('قالب منتصف الشهر')
  })

  it('rejects an explicit template that is not in force for the invoice period', async () => {
    const world = await seedDocumentsWorld()
    const futureTemplateId = await seedTemplate(
      world,
      world.org.commercialContractId,
      'قالب مستقبلي',
      world.org.legalEntityId,
      TEMPLATE_LAYOUT,
      nextDocId('ITS-FUTURE'),
      '2026-12-01',
    )
    await expect(
      createInvoiceService().preview(
        {
          commercial_contract_id: world.org.commercialContractId,
          work_package_id: world.org.workPackageId,
          period: DOC_PERIOD,
          template_id: futureTemplateId,
        },
        worldScope(world),
      ),
    ).rejects.toMatchObject({ status: 422 })
  })

  it('does not let an invoice template version move to another series or contract', async () => {
    const world = await seedDocumentsWorld()
    const templateId = await seedTemplate(world, world.org.commercialContractId, 'قالب ثابت')
    const service = createInvoiceTemplateService()
    const update = {
      name_ar: 'قالب ثابت',
      commercial_contract_id: world.org.commercialContractId,
      layout: invoiceTemplateLayoutSchema.parse({}),
      valid_from: '2026-01-01',
    }
    await expect(service.update(templateId, { ...update, series_id: nextDocId('ITS-OTHER') },
      writeContext(world.readerUserId, 'try moving template series'))).rejects.toMatchObject({ status: 422 })
    await expect(service.update(templateId, { ...update, commercial_contract_id: null },
      writeContext(world.readerUserId, 'try moving template contract'))).rejects.toMatchObject({ status: 422 })
  })

  it('appends a template version to the requested series and inherits its contract owner', async () => {
    const world = await seedDocumentsWorld()
    const templateId = await seedTemplate(world, world.org.commercialContractId, 'قالب السلسلة')
    const { rows } = await ownerPool().query<{ series_id: string }>(
      'SELECT series_id FROM invoice_template WHERE id = $1',
      [templateId],
    )
    const seriesId = rows[0]?.series_id
    if (!seriesId) throw new Error('successor-invoice-template: missing series from template seed')

    const result = await createInvoiceTemplateService().create(
      {
        series_id: seriesId,
        name_ar: 'قالب السلسلة - إصدار جديد',
        layout: invoiceTemplateLayoutSchema.parse({}),
        valid_from: '2026-12-01',
      },
      writeContext(world.readerUserId, 'append invoice template version'),
    )
    expect(result.template.series_id).toBe(seriesId)
    expect(result.template.commercial_contract_id).toBe(world.org.commercialContractId)
    const { rows: predecessor } = await ownerPool().query<{ valid_to: string | null }>(
      'SELECT valid_to::text AS valid_to FROM invoice_template WHERE id = $1',
      [templateId],
    )
    expect(predecessor[0]?.valid_to).toBe('2026-12-01')
  })

  it('returns a handled Arabic 409 when another live series uses the same template name', async () => {
    const world = await seedDocumentsWorld()
    await seedTemplate(world, world.org.commercialContractId, 'فاتورة العمالة')
    await expect(createInvoiceTemplateService().create(
      {
        name_ar: 'فاتورة العمالة',
        commercial_contract_id: world.org.commercialContractId,
        layout: invoiceTemplateLayoutSchema.parse({}),
        valid_from: '2026-01-01',
      },
      writeContext(world.readerUserId, 'reject duplicate live template name'),
    )).rejects.toMatchObject({
      status: 409,
      messageAr: 'يوجد قالب نشط بالاسم «فاتورة العمالة» لهذا العقد',
    })
  })

  it('refuses an explicitly requested template from an unrelated contract', async () => {
    const world = await seedDocumentsWorld()
    const otherOrg = await seedOrgFixture({ n: 2 })
    const unrelatedTemplateId = await seedTemplate(
      world,
      otherOrg.commercialContractId,
      'قالب عقد آخر',
    )
    const { successor } = await createSuccessor(
      world,
      world.org.commercialContractId,
      `${DOC_PERIOD}-01`,
    )

    await expect(
      createInvoiceService().preview(
        {
          commercial_contract_id: successor.id,
          period: DOC_PERIOD,
          template_id: unrelatedTemplateId,
        },
        worldScope(world),
      ),
    ).rejects.toMatchObject({ status: 422 })
  })

  it('does not follow a predecessor pointer across legal entities', async () => {
    const world = await seedDocumentsWorld()
    const otherOrg = await seedOrgFixture({ n: 2 })
    const otherEntityId = nextDocId('LETPL')
    let crossEntityTemplateId: string | undefined
    let testSuccessorId: string | undefined
    let successorTemplateId: string | null = null
    try {
      await ownerPool().query(
        `INSERT INTO legal_entity (id, code, name_ar, name_en, is_default)
         VALUES ($1, $2, 'كيان اختبار مختلف', 'Different test entity', false)`,
        [otherEntityId, `LETPL-${otherEntityId}`],
      )
      await ownerPool().query('UPDATE commercial_contract SET legal_entity_id = $2 WHERE id = $1', [
        otherOrg.commercialContractId,
        otherEntityId,
      ])
      crossEntityTemplateId = await seedTemplate(
        world,
        otherOrg.commercialContractId,
        'قالب من كيان مختلف',
      )
      const { successor } = await createSuccessor(
        world,
        world.org.commercialContractId,
        `${DOC_PERIOD}-01`,
      )
      testSuccessorId = successor.id
      successorTemplateId = successor.invoice_template_id
      // The single-column FK permits this deliberately malformed link; the chain predicate
      // must stop when the predecessor's legal entity differs from the successor's.
      await ownerPool().query(
        `UPDATE commercial_contract
            SET supersedes_commercial_contract_id = $2,
                invoice_template_id = $3
          WHERE id = $1`,
        [successor.id, otherOrg.commercialContractId, crossEntityTemplateId],
      )

      app = await createTestApp()
      const agent = await staffAgent(app)
      const listed = await agent.get('/api/invoice-templates').query({ contract: successor.id })
      expect(listed.status, listed.text).toBe(200)
      expect((listed.body as TemplateListBody).rows.map((row) => row.id)).not.toContain(
        crossEntityTemplateId,
      )

      await expect(
        createInvoiceService().preview(
          {
            commercial_contract_id: successor.id,
            period: DOC_PERIOD,
            template_id: crossEntityTemplateId,
          },
          worldScope(world),
        ),
      ).rejects.toMatchObject({ status: 422 })
    } finally {
      if (testSuccessorId) {
        await ownerPool().query(
          `UPDATE commercial_contract
              SET invoice_template_id = $2,
                  supersedes_commercial_contract_id = $3
            WHERE id = $1`,
          [testSuccessorId, successorTemplateId, world.org.commercialContractId],
        )
      }
      if (crossEntityTemplateId) {
        await ownerPool().query('DELETE FROM invoice_template WHERE id = $1', [crossEntityTemplateId])
      }
      // Keep the seeded contract with its original fixture data; restore it before removing
      // the temporary entity because commercial_contract.legal_entity_id references it.
      await ownerPool().query('UPDATE commercial_contract SET legal_entity_id = $2 WHERE id = $1', [
        otherOrg.commercialContractId,
        world.org.legalEntityId,
      ])
      await ownerPool().query('DELETE FROM legal_entity WHERE id = $1', [otherEntityId])
    }
  })
})

function worldScope(world: DocumentsWorld) {
  return {
    principal: {
      userAccountId: world.readerUserId,
      realm: 'staff' as const,
      roles: ['commercial'],
      permissions: [],
      legalEntityId: world.org.legalEntityId,
    },
    scopes: [{ kind: 'legal_entity' as const, ref: world.org.legalEntityId }],
    asOf: DOC_PERIOD,
  }
}

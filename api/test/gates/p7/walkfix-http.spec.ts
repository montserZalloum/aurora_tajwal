import { Dec, invoiceRowSchema, quotationRowSchema } from '@tajwal/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MASKED_VALUE } from '../../../src/kernel/iam/index.js'
import { createBillingRunService, createInvoiceService } from '../../../src/money/billing/index.js'
import { seedDraftRuleSet, seedFieldVisibility, seedUser } from '../../fixtures/p0/index.js'
import {
  addAttendanceDay,
  DOC_PERIOD,
  insertRow,
  nextDocId,
  seedBillingReason,
  seedDocumentsWorld,
  writeContext,
} from '../../fixtures/p7/documents-world.js'
import {
  seedAttendanceDays,
  seedDayClassificationRows,
  seedEngineSubject,
  writeCtx,
} from '../../fixtures/p7/engine-world.js'
import { ownerPool } from '../../setup.js'
import { externalAgent, seedExternalRepFixture } from '../../fixtures/p1/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { fieldRowsFor } from '../../authz/matrix.js'
import { completeDepartmentDaysFixture } from '../../fixtures/approval/complete-sheets.js'

const HOUR = 3600
const UNBILLED_PERIOD = '2026-05'

async function seedInvoiceRows() {
  const world = await seedDocumentsWorld({ names: ['عامل اختبار الفوترة'] })
  const person = world.people[0]
  if (!person) throw new Error('walkfix invoices: fixture seeded no person')

  await addAttendanceDay(world, person.id, '2026-07-01', [
    { hour_class: 'regular', seconds: 8 * HOUR },
  ])
  await addAttendanceDay(world, person.id, '2026-08-01', [
    { hour_class: 'regular', seconds: 4 * HOUR },
  ])

  const service = createInvoiceService()
  const ctx = writeContext(world.readerUserId)
  await service.createDraft(
    {
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: '2026-07',
    },
    ctx,
  )
  await service.createDraft(
    {
      commercial_contract_id: world.org.commercialContractId,
      work_package_id: world.org.workPackageId,
      period: '2026-08',
    },
    ctx,
  )
  return world
}

async function seedQuotation(
  world: Awaited<ReturnType<typeof seedDocumentsWorld>>,
  status: 'draft' | 'sent',
): Promise<string> {
  const id = nextDocId('QTNO')
  await insertRow('quotation', {
    id,
    client_id: world.org.clientId,
    status,
    title_ar: 'عرض سعر للاختبار',
    valid_from: DOC_PERIOD + '-01',
    prepared_by: world.readerUserId,
    commercial_contract_id: world.org.commercialContractId,
  })
  return id
}

async function seedVisibleBillingLine() {
  const world = await seedDocumentsWorld({ names: ['عامل اختبار الإظهار'] })
  const person = world.people[0]
  if (!person) throw new Error('walkfix field visibility: fixture seeded no person')
  const day = await addAttendanceDay(world, person.id, DOC_PERIOD + '-01', [
    { hour_class: 'regular', seconds: HOUR },
  ])
  const lineId = day.lineIds[0]
  if (!lineId) throw new Error('walkfix field visibility: fixture produced no billing line')
  return { world, lineId }
}

describe('P7-WALKFIX-A · HTTP regressions for the T18 billing walk', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('GET /api/invoices pages parseable rows and keeps full-set totals in the envelope', async () => {
    await seedInvoiceRows()
    const { agent } = await app.asStaffWith(['billing.invoice.manage'])

    const response = await agent.get('/api/invoices?page=1&limit=500')

    expect(response.status, response.text).toBe(200)
    const rows = (response.body.rows as unknown[]).map((row) => invoiceRowSchema.parse(row))
    expect(rows).toHaveLength(2)

    const totals = response.body.totals as Record<'total' | 'tax' | 'grand_total', string>
    for (const key of ['total', 'tax', 'grand_total'] as const) {
      const sum = rows.reduce((value, row) => value.add(row[key]), new Dec(0))
      expect(new Dec(totals[key]).eq(sum), key + ' is aggregated over the returned invoice rows').toBe(true)
    }
  })

  it('GET /api/quotations lists unfiltered and filtered pages whose rows parse as quotation rows', async () => {
    const world = await seedDocumentsWorld()
    await seedQuotation(world, 'draft')
    await seedQuotation(world, 'sent')
    const { agent } = await app.asStaffWith(['billing.quotation.view'])

    const paths = [
      '/api/quotations?page=1&limit=25',
      '/api/quotations?client=' + world.org.clientId + '&status=draft&page=1&limit=25',
    ]
    for (const path of paths) {
      const response = await agent.get(path)
      expect(response.status, response.text).toBe(200)
      const rows = (response.body.rows as unknown[]).map((row) => quotationRowSchema.parse(row))
      expect(rows.length).toBe(path.includes('status=draft') ? 1 : 2)
    }
  })

  it('masks exact_amount exactly like amount for a site supervisor billing-lines read', async () => {
    const { world, lineId } = await seedVisibleBillingLine()
    const supervisor = await seedUser({
      login: 'walkfix-site-supervisor',
      roles: [{ code: 'site_supervisor', permissions: ['billing.billing_line.read'] }],
      scopes: [
        { kind: 'legal_entity', ref: world.org.legalEntityId },
        { kind: 'site', ref: world.org.siteId },
      ],
    })
    const roleId = supervisor.roleIds[0]
    if (!roleId) throw new Error('walkfix field visibility: supervisor has no role')
    await seedFieldVisibility(
      fieldRowsFor('site_supervisor').map((row) => ({
        roleId,
        entity: row.entity,
        field: row.field,
        visibility: row.expect,
      })),
    )
    const agent = await app.as(supervisor.id)

    const response = await agent.get(
      '/api/billing/lines?contract=' + world.org.commercialContractId + '&period=' + DOC_PERIOD,
    )
    expect(response.status, response.text).toBe(200)
    const line = (response.body.rows as Array<Record<string, unknown>>).find((row) => row.id === lineId)
    expect(line).toBeDefined()
    expect(line?.amount).toBe(MASKED_VALUE)
    expect(line?.exact_amount).toBe(line?.amount)
    expect(line?._masked).toMatchObject({ amount: true, exact_amount: true })
  })

  it('does not allow an external-realm request to reach billing-lines', async () => {
    const { world } = await seedVisibleBillingLine()
    const rep = await seedExternalRepFixture({ clientId: world.org.clientId })
    const agent = await externalAgent(app, rep)

    const response = await agent.get('/api/billing/lines')

    expect(response.status, response.text).toBe(403)
  })

  it('a non-billable line on a billable record appears in profitability after the real PUT', async () => {
    const subject = await seedEngineSubject({ n: 71 })
    const ruleSet = await seedDraftRuleSet({})
    const [record] = await seedAttendanceDays({
      contract: subject.contract,
      days: [{ date: UNBILLED_PERIOD + '-10', payableSeconds: 8 * HOUR }],
    })
    if (!record) throw new Error('walkfix unbilled cost: fixture produced no attendance record')
    await seedDayClassificationRows([
      {
        id: 'DC-P7-WALKFIX-UNBILLED',
        attendanceRecordId: record.id,
        employmentContractId: subject.contract.id,
        personId: subject.person.id,
        entryDate: record.entryDate,
        rosterSeconds: 8 * HOUR,
        rosterDayKind: 'work',
        basicSeconds: record.payableSeconds,
        overtimeSeconds: 0,
        restDaySeconds: 0,
        holidaySeconds: 0,
        authorisedOvertimeSeconds: 0,
        unauthorisedOvertimeSeconds: 0,
        classificationSource: 'roster_comparison',
        ruleSetId: ruleSet.id,
        ruleSetVersion: 1,
      },
    ])
    await completeDepartmentDaysFixture({
      departmentId: subject.org.openDepartmentId,
      yearMonth: UNBILLED_PERIOD,
    })
    await createBillingRunService().start(
      { scope: { commercial_contract_id: subject.org.commercialContractId }, period: UNBILLED_PERIOD },
      writeCtx(),
    )
    const { rows } = await ownerPool().query<{ id: string; billable: boolean }>(
      'SELECT id, billable FROM billing_line WHERE attendance_record_id = $1 AND status <> $2',
      [record.id, 'void'],
    )
    const line = rows[0]
    if (!line) throw new Error('walkfix unbilled cost: billing run produced no line')
    expect(line.billable).toBe(true)

    const reasonCodeId = await seedBillingReason()
    const { agent } = await app.asStaffWith([
      'billing.billing_line.set_billable',
      'billing.profitability.compute',
      'billing.profitability.read',
    ])
    const changed = await agent.put('/api/billing/lines/' + line.id + '/billable').send({
      billable: false,
      reason_code_id: reasonCodeId,
      note: 'استبعاد بند من الفوترة',
    })
    expect(changed.status, changed.text).toBe(200)
    expect(changed.body.billable).toBe(false)

    const scope = {
      scope_kind: 'commercial_contract',
      scope_ref: subject.org.commercialContractId,
      from: UNBILLED_PERIOD,
      to: UNBILLED_PERIOD,
    }
    const computed = await agent.post('/api/profitability/compute').send(scope)
    expect(computed.status, computed.text).toBe(201)

    const response = await agent.get('/api/profitability').query(scope)
    expect(response.status, response.text).toBe(200)
    const unbilled = response.body.lines.unbilled_cost as Array<{ row_count: number }>
    expect(unbilled.reduce((count, row) => count + row.row_count, 0)).toBe(1)
  })
})

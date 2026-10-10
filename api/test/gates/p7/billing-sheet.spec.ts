import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedAttendanceDays, seedEngineSubject } from '../../fixtures/p7/engine-world.js'
import { insertBillingLine } from '../../fixtures/p7/analysis-world.js'
import { seedDailySheetFixture } from '../../fixtures/p3/index.js'
import { seedContractFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const PERIOD = '2026-07'
const ENTRY_DATE = `${PERIOD}-06`
const FOREIGN_ENTITY_ID = 'LE-P7-T16A-SHEET-FOREIGN'
const FOREIGN_CLIENT_ID = 'CST-P7-T16A-SHEET-FOREIGN'
const FOREIGN_CONTRACT_ID = 'CMC-P7-T16A-SHEET-FOREIGN'

type LineInput = {
  id: string
  recordId?: string
  classificationId?: string
  personId?: string
  employmentContractId?: string
  subject: Awaited<ReturnType<typeof seedEngineSubject>>
  hourClass: 'regular' | 'overtime' | 'overtime_holiday'
  seconds: number
  status?: 'draft' | 'held' | 'void'
  holdReason?: 'unauthorised_overtime' | null
}

async function insertSheetLine(input: LineInput): Promise<void> {
  const status = input.status ?? 'draft'
  await insertBillingLine({
    id: input.id,
    source_kind: 'attendance',
    attendance_record_id: input.recordId,
    billing_classification_id: input.classificationId,
    person_id: input.personId,
    employment_contract_id: input.employmentContractId,
    entry_date: ENTRY_DATE,
    period_of_work: PERIOD,
    work_package_id: input.subject.org.workPackageId,
    commercial_contract_id: input.subject.org.commercialContractId,
    department_id: input.subject.org.openDepartmentId,
    billing_title_id: input.subject.lookups.billingTitleId,
    grade_id: input.subject.lookups.gradeIds[0],
    hour_class: input.hourClass,
    classification_source: 'roster_comparison',
    quantity_seconds: input.seconds,
    uom: 'hour',
    unit_rate: '1.00000000000000000000',
    rate_source: 'contract_rate',
    exact_amount: '1.00000000000000000000',
    amount: '1.0000',
    billable: status !== 'held',
    hold_reason: input.holdReason ?? null,
    adjusts_billing_line_id: null,
    status,
  })
}

async function insertAdjustmentLine(
  id: string,
  commercialContractId: string,
  adjustsBillingLineId: string,
): Promise<void> {
  await insertBillingLine({
    id,
    source_kind: 'adjustment',
    period_of_work: PERIOD,
    commercial_contract_id: commercialContractId,
    hour_class: 'regular',
    classification_source: 'none',
    quantity_seconds: -9000,
    uom: 'hour',
    unit_rate: '1.00000000000000000000',
    rate_source: 'contract_rate',
    exact_amount: '-1.00000000000000000000',
    amount: '-1.0000',
    billable: true,
    adjusts_billing_line_id: adjustsBillingLineId,
    status: 'draft',
  })
}

async function seedForeignContract(): Promise<string> {
  await ownerPool().query(
    `INSERT INTO legal_entity (id, code, name_ar, name_en)
     VALUES ($1, 'P7-T16A-SHEET-FOREIGN', 'جهة كشف أجنبية', 'Foreign sheet entity')
     ON CONFLICT DO NOTHING`,
    [FOREIGN_ENTITY_ID],
  )
  await ownerPool().query(
    `INSERT INTO client (id, legal_entity_id, code, name_ar, name_en, status, created_by)
     VALUES ($1, $2, 'P7-T16A-SHEET-FOREIGN', 'عميل كشف أجنبي', 'Foreign sheet client', 'active', 'p7-t16a')
     ON CONFLICT DO NOTHING`,
    [FOREIGN_CLIENT_ID, FOREIGN_ENTITY_ID],
  )
  await ownerPool().query(
    `INSERT INTO commercial_contract
       (id, legal_entity_id, client_id, series_id, contract_number, valid_from, status, created_by)
     VALUES ($1, $2, $3, $1, 'P7-T16A-SHEET-FOREIGN', '2026-01-01', 'active', 'p7-t16a')
     ON CONFLICT DO NOTHING`,
    [FOREIGN_CONTRACT_ID, FOREIGN_ENTITY_ID, FOREIGN_CLIENT_ID],
  )
  return FOREIGN_CONTRACT_ID
}

describe('GET /api/billing/sheet (R-40)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('excludes void and adjustment lines, flags held hours, pages people, and keeps whole-period totals', async () => {
    const first = await seedEngineSubject({ n: 41 })
    const secondPerson = await seedPersonFixture({ n: 42 })
    const secondContract = await seedContractFixture({
      n: 42,
      personId: secondPerson.id,
      siteId: first.org.siteId,
      departmentId: first.org.openDepartmentId,
      workPackageId: first.org.workPackageId,
      jobTitleId: first.lookups.jobTitleIds[0],
      gradeId: first.lookups.gradeIds[0],
      billingTitleId: first.lookups.billingTitleId,
    })
    const [firstRecord] = await seedAttendanceDays({
      contract: first.contract,
      days: [{ date: ENTRY_DATE, payableSeconds: 7200 }],
    })
    const [secondRecord] = await seedAttendanceDays({
      contract: secondContract,
      days: [{ date: ENTRY_DATE, payableSeconds: 10800 }],
    })
    if (!firstRecord || !secondRecord) throw new Error('sheet fixture needs two attendance records')

    const firstClassificationId = 'BCLS-P7-T16A-SHEET-P1'
    const secondClassificationId = 'BCLS-P7-T16A-SHEET-P2'
    await ownerPool().query(
      `INSERT INTO billing_classification
         (id, attendance_record_id, employment_contract_id, person_id, entry_date, source_code,
          actual_seconds, regular_seconds)
       VALUES ($1, $2, $3, $4, $5::date, 'roster_comparison', 7200, 7200),
              ($6, $7, $8, $9, $5::date, 'roster_comparison', 10800, 10800)`,
      [
        firstClassificationId,
        firstRecord.id,
        first.contract.id,
        first.person.id,
        ENTRY_DATE,
        secondClassificationId,
        secondRecord.id,
        secondContract.id,
        secondPerson.id,
      ],
    )
    const regularId = 'BL-P7-T16A-SHEET-P1-REGULAR'
    await insertSheetLine({
      id: regularId,
      subject: first,
      recordId: firstRecord.id,
      classificationId: firstClassificationId,
      personId: first.person.id,
      employmentContractId: first.contract.id,
      hourClass: 'regular',
      seconds: 3600,
    })
    await insertSheetLine({
      id: 'BL-P7-T16A-SHEET-P1-HELD',
      subject: first,
      recordId: firstRecord.id,
      classificationId: firstClassificationId,
      personId: first.person.id,
      employmentContractId: first.contract.id,
      hourClass: 'overtime',
      seconds: 1800,
      status: 'held',
      holdReason: 'unauthorised_overtime',
    })
    await insertSheetLine({
      id: 'BL-P7-T16A-SHEET-P1-VOID',
      subject: first,
      recordId: firstRecord.id,
      classificationId: firstClassificationId,
      personId: first.person.id,
      employmentContractId: first.contract.id,
      hourClass: 'regular',
      seconds: 9999,
      status: 'void',
    })
    await insertAdjustmentLine(
      'BL-P7-T16A-SHEET-ADJ-P1',
      first.org.commercialContractId,
      regularId,
    )
    await insertSheetLine({
      id: 'BL-P7-T16A-SHEET-P2-REGULAR',
      subject: { ...first, contract: secondContract, person: secondPerson },
      recordId: secondRecord.id,
      classificationId: secondClassificationId,
      personId: secondPerson.id,
      employmentContractId: secondContract.id,
      hourClass: 'regular',
      seconds: 7200,
    })
    await seedDailySheetFixture({
      siteId: first.org.siteId,
      departmentId: first.org.openDepartmentId,
      sheetDate: ENTRY_DATE,
      status: 'supervisor_signed',
    })

    const { agent } = await app.asStaffWith(['billing.billing_sheet.read'])
    const firstPage = await agent.get('/api/billing/sheet').query({
      contract: first.org.commercialContractId,
      period: PERIOD,
      page: 1,
      limit: 1,
    })
    expect(firstPage.status, firstPage.text).toBe(200)
    expect(firstPage.body.total_row_count).toBe(2)
    expect(firstPage.body.rows).toHaveLength(1)
    expect(firstPage.body.rows[0]?.cells).toEqual(expect.arrayContaining([
      expect.objectContaining({ hour_class: 'regular', quantity_seconds: 3600, held: false }),
      expect.objectContaining({ hour_class: 'overtime', quantity_seconds: 1800, held: true }),
    ]))
    expect(firstPage.body.rows[0]?.cells).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ quantity_seconds: 9999 }),
      expect.objectContaining({ quantity_seconds: -9000 }),
    ]))
    expect(firstPage.body.totals).toEqual({
      by_hour_class: { regular: 10800, overtime: 1800, overtime_holiday: 0 },
      computed_seconds: 12600,
      signed_seconds: 18000,
      difference_seconds: 5400,
    })

    const secondPage = await agent.get('/api/billing/sheet').query({
      contract: first.org.commercialContractId,
      period: PERIOD,
      page: 2,
      limit: 1,
    })
    expect(secondPage.status, secondPage.text).toBe(200)
    expect(secondPage.body.total_row_count).toBe(2)
    expect(secondPage.body.rows).toHaveLength(1)
    expect(secondPage.body.rows[0]?.person_id).not.toBe(firstPage.body.rows[0]?.person_id)
    expect(secondPage.body.rows[0]?.cells).toEqual([
      expect.objectContaining({ hour_class: 'regular', quantity_seconds: 7200, held: false }),
    ])
    expect(secondPage.body.totals).toEqual(firstPage.body.totals)
  })

  it('returns 404 for a contract from another legal entity', async () => {
    const foreignContractId = await seedForeignContract()
    const { agent } = await app.asStaffWith(['billing.billing_sheet.read'])
    const response = await agent.get('/api/billing/sheet').query({ contract: foreignContractId, period: PERIOD })
    expect(response.status, response.text).toBe(404)
  })

  it('requires billing.billing_sheet.read', async () => {
    const subject = await seedEngineSubject({ n: 43 })
    const { agent } = await app.asStaffWith(['billing.quotation.view'])
    const response = await agent
      .get('/api/billing/sheet')
      .query({ contract: subject.org.commercialContractId, period: PERIOD })
    expect(response.status, response.text).toBe(403)
  })
})

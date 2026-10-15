import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestApp, type TestApp } from '../../support/app.js'
import { seedLookupsFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

describe('G-62 · E-3 contract device work code', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('accepts and reads back the work code entered on the E-3 create form', async () => {
    const org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const person = await seedPersonFixture()
    const { agent } = await app.asStaff()
    const response = await agent.post(`/api/persons/${person.id}/contracts`).send({
      site_id: org.siteId,
      department_id: org.openDepartmentId,
      work_package_id: org.workPackageId,
      job_title_id: lookups.jobTitleIds[0],
      grade_id: lookups.gradeIds[0],
      attendance_type: 'يوميات',
      effective_from: '2026-01-01',
      pay_rate_kind: 'daily',
      pay_rate: '25.0000',
      overtime_eligible: true,
      is_primary: true,
      device_work_code: 'CEMO05-07',
    })

    expect(response.status, response.text).toBe(201)
    expect(response.body.contract.device_work_code).toBe('CEMO05-07')
    const { rows } = await ownerPool().query<{ device_work_code: string | null }>(
      'SELECT device_work_code FROM employment_contract WHERE id = $1',
      [response.body.contract.id],
    )
    expect(rows[0]?.device_work_code).toBe('CEMO05-07')
  })
})

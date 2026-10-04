import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { allowedPermissions } from '../../authz/matrix.js'
import { seedLookupsFixture, seedOrgFixture, witnessScaffolder } from '../../fixtures/p1/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'
import { ownerPool } from '../../setup.js'

describe('E-3 narrow work-package options', () => {
  let app: TestApp
  let org: Awaited<ReturnType<typeof seedOrgFixture>>
  let witness: Awaited<ReturnType<typeof witnessScaffolder>>

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app.close() })
  beforeEach(async () => {
    org = await seedOrgFixture()
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    witness = await witnessScaffolder({ org, lookups })
  })

  it('lets HR read only narrow options while the budget-bearing work-package list stays forbidden', async () => {
    const { agent } = await app.asStaffWith(allowedPermissions('hr'))
    const result = await agent.get(`/api/employment-contracts/work-package-options?site_id=${org.siteId}&effective_from=2026-05-01`)
    expect(result.status).toBe(200)
    expect(result.body.rows).toEqual([expect.objectContaining({
      id: org.workPackageId,
      name_ar: expect.any(String),
      client_name_ar: expect.any(String),
      commercial_contract_code: expect.any(String),
      valid_from: expect.any(String),
      commercial_contract_valid_from: expect.any(String),
    })])
    expect(result.body.rows[0]).not.toHaveProperty('budget')
    expect(result.body.rows[0]).not.toHaveProperty('legal_entity_id')
    expect(Object.keys(result.body.rows[0]).sort()).toEqual([
      'id', 'name_ar', 'client_name_ar', 'commercial_contract_code', 'valid_from', 'valid_to',
      'commercial_contract_valid_from', 'commercial_contract_valid_to',
    ].sort())
    expect((await agent.get('/api/work-packages')).status).toBe(403)
    const foreignLegalEntityId = 'LE-E3WP-OPTIONS-FOREIGN'
    await ownerPool().query(
      'INSERT INTO legal_entity (id, code, name_ar, is_default) VALUES ($1, $2, $3, false) ON CONFLICT (id) DO NOTHING',
      [foreignLegalEntityId, 'E3WP-OF', 'كيان خيارات أجنبي'],
    )
    const { agent: foreignAgent } = await app.asStaffOf(foreignLegalEntityId)
    const foreignSite = await foreignAgent.get(`/api/employment-contracts/work-package-options?site_id=${org.siteId}&effective_from=2026-05-01`)
    expect(foreignSite.status).toBe(200)
    expect(foreignSite.body.rows).toEqual([])
  })

  it('keeps project-manager and admin work-package access intact', async () => {
    for (const role of ['project_manager', 'super_admin'] as const) {
      const { agent } = await app.asStaffWith(allowedPermissions(role))
      expect((await agent.get('/api/work-packages')).status, role).toBe(200)
    }
  })

  it('lists exactly the date-coherent package and accepts that same package on create', async () => {
    await ownerPool().query("UPDATE employment_contract SET effective_to = '2026-05-01' WHERE id = $1", [witness.contractId])
    const { agent } = await app.asStaffWith(allowedPermissions('hr'))
    const result = await agent.get(`/api/employment-contracts/work-package-options?site_id=${org.siteId}&effective_from=2026-05-01`)
    expect(result.status).toBe(200)
    expect(result.body.rows.map((row: { id: string }) => row.id)).toContain(org.workPackageId)

    const created = await agent.post(`/api/persons/${witness.personId}/contracts`).send({
      site_id: org.siteId, department_id: org.openDepartmentId, work_package_id: org.workPackageId,
      job_title_id: witness.scaffolderTitleId, grade_id: null, contract_type_id: null,
      attendance_type: 'يوميات', effective_from: '2026-05-01', effective_to: null,
      pay_rate_kind: 'daily', pay_rate: '31.0000', billing_title_id: null, billing_rate: null,
      overtime_eligible: true, is_primary: false, pay_model_override_id: null, device_work_code: null,
    })
    expect(created.status).toBe(201)
    expect(created.body.contract.work_package_id).toBe(org.workPackageId)
  })

  it('filters an expired commercial contract and create refuses that package with Arabic 422', async () => {
    await ownerPool().query("UPDATE employment_contract SET effective_to = '2026-05-01' WHERE id = $1", [witness.contractId])
    await ownerPool().query("UPDATE commercial_contract SET valid_to = '2026-04-30' WHERE id = $1", [org.commercialContractId])
    const { agent } = await app.asStaffWith(allowedPermissions('hr'))
    const result = await agent.get(`/api/employment-contracts/work-package-options?site_id=${org.siteId}&effective_from=2026-05-01`)
    expect(result.status).toBe(200)
    expect(result.body.rows.map((row: { id: string }) => row.id)).not.toContain(org.workPackageId)

    const refused = await agent.post(`/api/persons/${witness.personId}/contracts`).send({
      site_id: org.siteId, department_id: org.openDepartmentId, work_package_id: org.workPackageId,
      job_title_id: witness.scaffolderTitleId, grade_id: null, contract_type_id: null,
      attendance_type: 'يوميات', effective_from: '2026-05-01', effective_to: null,
      pay_rate_kind: 'daily', pay_rate: '31.0000', billing_title_id: null, billing_rate: null,
      overtime_eligible: true, is_primary: false, pay_model_override_id: null, device_work_code: null,
    })
    expect(refused.status).toBe(422)
    expect(refused.body.message_ar).toEqual(expect.any(String))
  })
})

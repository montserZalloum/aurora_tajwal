import { beforeEach, describe, expect, it } from 'vitest'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import { seedLookupsFixture, seedOrgFixture, witnessScaffolder } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

describe('E-3 employment contract work-package coherence', () => {
  const service = createContractService()
  let org: Awaited<ReturnType<typeof seedOrgFixture>>
  let lookups: Awaited<ReturnType<typeof seedLookupsFixture>>
  let witness: Awaited<ReturnType<typeof witnessScaffolder>>
  let ctx: ScopeContext

  beforeEach(async () => {
    org = await seedOrgFixture()
    lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    witness = await witnessScaffolder({ org, lookups })
    ctx = {
      principal: { userAccountId: 'E3WPTESTACTOR0000000000001', realm: 'staff', roles: ['hr'], permissions: [...PERMISSIONS], legalEntityId: org.legalEntityId },
      scopes: [
        { kind: 'legal_entity', ref: org.legalEntityId }, { kind: 'client', ref: org.clientId },
        { kind: 'site', ref: org.siteId }, { kind: 'department', ref: org.openDepartmentId },
        { kind: 'work_package', ref: org.workPackageId },
      ],
      asOf: '2026-01-01',
    }
  })
  it('accepts a package coherent with the site client and effective date on create', async () => {
    const result = await service.create(witness.personId, {
      site_id: org.siteId, department_id: org.openDepartmentId, work_package_id: org.workPackageId,
      job_title_id: witness.scaffolderTitleId, grade_id: null, contract_type_id: null,
      attendance_type: 'يوميات', effective_from: '2026-05-01', effective_to: null,
      pay_rate_kind: 'daily', pay_rate: '31.0000', billing_title_id: null, billing_rate: null,
      overtime_eligible: true, is_primary: false, pay_model_override_id: null, device_work_code: null,
    }, ctx)
    expect(result.contract.work_package_id).toBe(org.workPackageId)
  })

  it('rejects a foreign-entity package with an Arabic 422 DomainError', async () => {
    const { rows } = await ownerPool().query<{ id: string }>("INSERT INTO legal_entity (id, code, name_ar, is_default) VALUES ('LE-E3WP-FOREIGN','E3WP-F','كيان آخر',false) RETURNING id")
    await ownerPool().query('UPDATE work_package SET legal_entity_id = $2 WHERE id = $1', [org.workPackageId, rows[0]!.id])
    await expect(service.create(witness.personId, {
      site_id: org.siteId, department_id: org.openDepartmentId, work_package_id: org.workPackageId,
      job_title_id: witness.scaffolderTitleId, grade_id: null, contract_type_id: null,
      attendance_type: 'يوميات', effective_from: '2026-05-01', effective_to: null,
      pay_rate_kind: 'daily', pay_rate: '31.0000', billing_title_id: null, billing_rate: null,
      overtime_eligible: true, is_primary: false, pay_model_override_id: null, device_work_code: null,
    }, ctx)).rejects.toMatchObject({ status: 422, messageAr: expect.any(String) })
  })

  it('rejects a package for another site client with an Arabic 422', async () => {
    const otherOrg = await seedOrgFixture({ n: 2 })
    const error = await service.create(witness.personId, {
      site_id: org.siteId, department_id: org.openDepartmentId, work_package_id: otherOrg.workPackageId,
      job_title_id: witness.scaffolderTitleId, grade_id: null, contract_type_id: null,
      attendance_type: 'يوميات', effective_from: '2026-05-01', effective_to: null,
      pay_rate_kind: 'daily', pay_rate: '31.0000', billing_title_id: null, billing_rate: null,
      overtime_eligible: true, is_primary: false, pay_model_override_id: null, device_work_code: null,
    }, ctx).then(() => null, (cause: unknown) => cause)
    expect(error).toMatchObject({ status: 422, messageAr: expect.any(String), details: { fields: [expect.objectContaining({ path: 'work_package_id', message_ar: expect.any(String) })] } })
  })

  it('inherits an unnamed package and clears it when successor changes explicitly to null', async () => {
    await ownerPool().query('UPDATE employment_contract SET work_package_id = $2 WHERE id = $1', [witness.contractId, org.workPackageId])
    const inherited = await service.amend(witness.contractId, {
      effective_from: '2026-05-01', changes: { pay_rate: '32.0000' }, reason: 'تعديل اختبار حزمة العمل',
    }, ctx)
    expect(inherited.successor.work_package_id).toBe(org.workPackageId)
    const cleared = await service.amend(inherited.successor.id, {
      effective_from: '2026-06-01', changes: { work_package_id: null }, reason: 'مسح حزمة العمل للاختبار',
    }, ctx)
    expect(cleared.successor.work_package_id).toBeNull()
  })

  it('accepts an explicitly named coherent package on a successor', async () => {
    const result = await service.amend(witness.contractId, {
      effective_from: '2026-05-01',
      changes: { work_package_id: org.workPackageId },
      reason: 'إضافة حزمة عمل متوافقة للعقد الخلف',
    }, ctx)
    expect(result.successor.work_package_id).toBe(org.workPackageId)
  })

  it('allows a pay-rate successor to inherit a package after its commercial contract expires', async () => {
    await ownerPool().query('UPDATE employment_contract SET work_package_id = $2 WHERE id = $1', [witness.contractId, org.workPackageId])
    await ownerPool().query("UPDATE commercial_contract SET valid_to = '2026-04-30' WHERE id = $1", [org.commercialContractId])

    const result = await service.amend(witness.contractId, {
      effective_from: '2026-05-01', changes: { pay_rate: '32.0000' }, reason: 'تعديل الأجر بعد انتهاء العقد التجاري',
    }, ctx)

    expect(result.successor.work_package_id).toBe(org.workPackageId)
  })

  it('rejects explicitly reselecting an expired package on a successor with an Arabic 422', async () => {
    await ownerPool().query('UPDATE employment_contract SET work_package_id = $2 WHERE id = $1', [witness.contractId, org.workPackageId])
    await ownerPool().query("UPDATE commercial_contract SET valid_to = '2026-04-30' WHERE id = $1", [org.commercialContractId])

    await expect(service.amend(witness.contractId, {
      effective_from: '2026-05-01', changes: { work_package_id: org.workPackageId }, reason: 'إعادة اختيار الحزمة المنتهية',
    }, ctx)).rejects.toMatchObject({ status: 422, messageAr: expect.any(String) })
  })
})

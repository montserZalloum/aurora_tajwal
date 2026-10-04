import { ulid } from 'ulid'
import { beforeEach, describe, expect, it } from 'vitest'
import { createContractService } from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { PERMISSIONS } from '../../authz/matrix.js'
import { seedLookupsFixture, seedOrgFixture, witnessScaffolder } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

describe('E-3 employment contract grade ownership', () => {
  const service = createContractService()
  let org: Awaited<ReturnType<typeof seedOrgFixture>>
  let lookups: Awaited<ReturnType<typeof seedLookupsFixture>>
  let witness: Awaited<ReturnType<typeof witnessScaffolder>>
  let ctx: ScopeContext
  let scaffolderGradeId: string

  beforeEach(async () => {
    org = await seedOrgFixture()
    lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    witness = await witnessScaffolder({ org, lookups })
    scaffolderGradeId = ulid()
    await ownerPool().query(
      `INSERT INTO grade (id, job_title_id, code, name_ar, sort_order)
       VALUES ($1, $2, 'PD677', 'درجة PD-677', 99)`,
      [scaffolderGradeId, witness.scaffolderTitleId],
    )
    ctx = {
      principal: { userAccountId: 'E3GRADETESTACTOR0000000000001', realm: 'staff', roles: ['hr'], permissions: [...PERMISSIONS], legalEntityId: org.legalEntityId },
      scopes: [
        { kind: 'legal_entity', ref: org.legalEntityId }, { kind: 'client', ref: org.clientId },
        { kind: 'site', ref: org.siteId }, { kind: 'department', ref: org.openDepartmentId },
      ],
      asOf: '2026-01-01',
    }
  })

  function createInput(gradeId: string | null) {
    return {
      site_id: org.siteId,
      department_id: org.openDepartmentId,
      work_package_id: null,
      job_title_id: witness.scaffolderTitleId,
      grade_id: gradeId,
      contract_type_id: null,
      attendance_type: 'يوميات' as const,
      effective_from: '2026-05-01',
      effective_to: null,
      pay_rate_kind: 'daily' as const,
      pay_rate: '31.0000',
      billing_title_id: null,
      billing_rate: null,
      overtime_eligible: true,
      is_primary: false,
      pay_model_override_id: null,
      device_work_code: null,
    }
  }

  it('creates a contract with a grade that belongs to its selected job title', async () => {
    const result = await service.create(witness.personId, createInput(scaffolderGradeId), ctx)
    expect(result.contract).toMatchObject({
      job_title_id: witness.scaffolderTitleId,
      grade_id: scaffolderGradeId,
    })
  })

  it('rejects a grade from another job title with an Arabic 422', async () => {
    const error = await service.create(witness.personId, createInput(lookups.gradeIds[2]), ctx).then(
      () => null,
      (cause: unknown) => cause,
    )
    expect(error).toMatchObject({
      status: 422,
      messageAr: expect.any(String),
      details: { fields: [expect.objectContaining({
        path: 'grade_id',
        code: 'not_for_job_title',
        message_ar: 'الدرجة لا تتبع المسمى الوظيفي المختار',
      })] },
    })
  })

  it('inherits the grade on a successor unless explicitly cleared', async () => {
    const inherited = await service.amend(witness.contractId, {
      effective_from: '2026-05-01',
      changes: { pay_rate: '32.0000' },
      reason: 'تعديل أجر لا يغيّر الدرجة',
    }, ctx)
    expect(inherited.successor.grade_id).toBe(lookups.gradeIds[0])

    const cleared = await service.amend(inherited.successor.id, {
      effective_from: '2026-06-01',
      changes: { grade_id: null },
      reason: 'مسح الدرجة من العقد الخلف',
    }, ctx)
    expect(cleared.successor.grade_id).toBeNull()
  })

  it('carries an inherited grade through a title change, as before PD-677 (A8 effective-dated title change)', async () => {
    // Only a NAMED grade is checked against the successor's title; the owner's PD-677
    // ruling added the selector, not a new refusal on inheritance.
    const result = await service.amend(witness.contractId, {
      effective_from: '2026-05-01',
      changes: { job_title_id: witness.scaffolderTitleId },
      reason: 'تغيير المسمى مع الدرجة الموروثة',
    }, ctx)
    expect(result.successor.job_title_id).toBe(witness.scaffolderTitleId)
    expect(result.successor.grade_id).toBe(lookups.gradeIds[0])
  })

  it('still refuses a NAMED grade that the successor title does not own', async () => {
    const error = await service.amend(witness.contractId, {
      effective_from: '2026-05-01',
      changes: { job_title_id: witness.scaffolderTitleId, grade_id: lookups.gradeIds[0]! },
      reason: 'تغيير المسمى مع درجة غير متوافقة',
    }, ctx).then(() => null, (cause: unknown) => cause)
    expect(error).toMatchObject({
      status: 422,
      details: { fields: [expect.objectContaining({ path: 'grade_id', code: 'not_for_job_title' })] },
    })
  })
})

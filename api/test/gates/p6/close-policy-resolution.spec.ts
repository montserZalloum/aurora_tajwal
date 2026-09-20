import { describe, expect, it } from 'vitest'
import type { DomainError } from '@tajwal/contracts'
import { defaultLegalEntityId, seedOrgFixture } from '../../fixtures/p1/index.js'
import { seedUser } from '../../fixtures/p0/index.js'
import { seedPayrollSettingsFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gates/p6/close-policy-resolution.spec.ts` — P6-T11's OWN gate for
 * `close-policy.service.ts`'s `resolveFor`/`update` (spec §1.3, PD-455), covering
 * what `m8-two-step-close-segregation.spec.ts` never exercises directly (every M8
 * case that touches `close_policy` seeds its OWN department-level row, so
 * `resolveFor`'s entity-level and shipped-default branches — and `update`'s
 * same-role refusal — are untested there):
 *
 *   1. `resolveFor` precedence — a department row beats an entity-wide
 *      (`department_id IS NULL`) row for the SAME department.
 *   2. `resolveFor` with no row at all for the department (and none entity-wide)
 *      resolves the SHIPPED DEFAULT: proposer `payroll_accountant`, approver `hr`,
 *      `alert_days_before = 2`.
 *   3. `resolveFor` on a LANDED row whose `target_day_of_month` is NULL falls back
 *      to `payroll_setting.close_target_day` (0605's own comment on the column) —
 *      distinct from case 2 (the shipped default ALSO reads that column, but for a
 *      row that does not exist at all, not one that exists with a NULL day).
 *   4. `update` refuses the same role for both proposer and approver (422).
 *
 * `seedUser` (fixtures/p0) for the role rows — no session, no HTTP: this file
 * exercises the SERVICE boundary directly, the same "no HTTP for a service boundary
 * spec" shape `gates/p6/delegation-resolution.spec.ts` uses.
 */

async function roleFor(code: string, login: string): Promise<string> {
  const { roleIds } = await seedUser({ login, realm: 'staff', roles: [{ code, permissions: [] }] })
  const roleId = roleIds[0]
  if (roleId === undefined) throw new Error(`roleFor: seedUser returned no role id for ${code}`)
  return roleId
}

async function seedPolicy(row: {
  id: string
  departmentId: string | null
  legalEntityId?: string
  proposerRoleId: string
  approverRoleId: string
  targetDay?: number | null
  alertDaysBefore?: number
  validFrom?: string
}): Promise<void> {
  await ownerPool().query(
    `INSERT INTO close_policy
       (id, legal_entity_id, department_id, proposer_role_id, approver_role_id,
        target_day_of_month, alert_days_before, valid_from)
     VALUES ($1, COALESCE($2, default_legal_entity_id()), $3, $4, $5, $6, $7, $8::date)`,
    [
      row.id,
      row.legalEntityId ?? null,
      row.departmentId,
      row.proposerRoleId,
      row.approverRoleId,
      row.targetDay === undefined ? 5 : row.targetDay,
      row.alertDaysBefore ?? 2,
      row.validFrom ?? '2020-01-01',
    ],
  )
}

describe('gates/p6/close-policy-resolution — resolveFor precedence and update segregation (P6-T11, spec §1.3)', () => {
  it('case 1 — a department row beats an entity-wide (department_id IS NULL) row for that department', async () => {
    const org = await seedOrgFixture({ n: 21 })
    const deptProposerRoleId = await roleFor('payroll_accountant', 'p6t11-c1-dept-proposer')
    const deptApproverRoleId = await roleFor('hr', 'p6t11-c1-dept-approver')
    const entityProposerRoleId = await roleFor('department_head', 'p6t11-c1-entity-proposer')
    const entityApproverRoleId = await roleFor('site_manager', 'p6t11-c1-entity-approver')

    await seedPolicy({
      id: 'P6T11CPOLICYDEPT0000000001',
      departmentId: org.openDepartmentId,
      proposerRoleId: deptProposerRoleId,
      approverRoleId: deptApproverRoleId,
    })
    await seedPolicy({
      id: 'P6T11CPOLICYENTY0000000001',
      departmentId: null,
      legalEntityId: org.legalEntityId,
      proposerRoleId: entityProposerRoleId,
      approverRoleId: entityApproverRoleId,
    })

    const { createClosePolicyService } = await import('../../../src/surfaces/workflow/index.js')
    const resolved = await createClosePolicyService().resolveFor(org.openDepartmentId, '2026-06-15')
    expect(resolved.proposer_role_id, 'the DEPARTMENT row wins over the entity-wide one').toBe(
      deptProposerRoleId,
    )
    expect(resolved.approver_role_id).toBe(deptApproverRoleId)

    // A SECOND department under the same entity, with NO department-level row of its
    // own, resolves the entity-wide row.
    const org2 = await seedOrgFixture({ n: 22 })
    const resolvedOther = await createClosePolicyService().resolveFor(org2.openDepartmentId, '2026-06-15')
    expect(resolvedOther.proposer_role_id, 'no department row — the entity-wide one applies').toBe(
      entityProposerRoleId,
    )
    expect(resolvedOther.approver_role_id).toBe(entityApproverRoleId)
  })

  it('case 1b — list(?department_id=) answers the GOVERNING policy: the department\'s own row, else the entity row, else nothing (the walk found P-11 reading the matrix\'s day beside an entity policy)', async () => {
    const org = await seedOrgFixture({ n: 23 })
    const proposer = await roleFor('payroll_accountant', 'p6t11-c1b-proposer')
    const approver = await roleFor('hr', 'p6t11-c1b-approver')
    const { createClosePolicyService } = await import('../../../src/surfaces/workflow/index.js')
    const none = await createClosePolicyService().list({ department_id: org.openDepartmentId, page: 1, limit: 50 })
    expect(none.rows, 'no row at all → empty (the shipped default is the reader\'s)').toHaveLength(0)
    expect(none.total_row_count).toBe(0)

    await seedPolicy({
      id: 'P6T11CPOLICYENTY0000000003',
      departmentId: null,
      legalEntityId: org.legalEntityId,
      proposerRoleId: proposer,
      approverRoleId: approver,
      targetDay: 3,
    })
    const entity = await createClosePolicyService().list({ department_id: org.openDepartmentId, page: 1, limit: 50 })
    expect(entity.rows.map((r) => r.department_id), 'the entity row governs a department without its own').toEqual([null])
    expect(entity.rows[0]?.target_day_of_month).toBe(3)

    await seedPolicy({
      id: 'P6T11CPOLICYDEPT0000000003',
      departmentId: org.openDepartmentId,
      proposerRoleId: proposer,
      approverRoleId: approver,
      targetDay: 7,
    })
    const own = await createClosePolicyService().list({ department_id: org.openDepartmentId, page: 1, limit: 50 })
    expect(own.rows.map((r) => r.department_id)).toEqual([org.openDepartmentId])
    expect(own.rows[0]?.target_day_of_month).toBe(7)
  })

  it('case 2 — no row at all (department or entity-wide) resolves the shipped default', async () => {
    const org = await seedOrgFixture({ n: 23 })
    // The shipped default names payroll_accountant/hr by CODE — seed those two role
    // rows into existence (the catalogue a real environment's migration 0005 already
    // carries) without granting them to anyone or writing a close_policy row.
    const proposerRoleId = await roleFor('payroll_accountant', 'p6t11-c2-proposer')
    const approverRoleId = await roleFor('hr', 'p6t11-c2-approver')

    const { createClosePolicyService } = await import('../../../src/surfaces/workflow/index.js')
    const resolved = await createClosePolicyService().resolveFor(org.openDepartmentId, '2026-06-15')
    expect(resolved.proposer_role_id, 'shipped default proposer is payroll_accountant').toBe(proposerRoleId)
    expect(resolved.approver_role_id, 'shipped default approver is hr').toBe(approverRoleId)
    expect(resolved.alert_days_before, 'shipped default alert_days_before is 2').toBe(2)
    expect(resolved.department_id, 'the shipped default is not a department row').toBeNull()
  })

  it('case 3 — a landed row with target_day_of_month NULL falls back to payroll_setting.close_target_day', async () => {
    const org = await seedOrgFixture({ n: 24 })
    const entityId = await defaultLegalEntityId()
    await seedPayrollSettingsFixture({ legalEntityId: entityId, closeTargetDay: 17 })

    const proposerRoleId = await roleFor('payroll_accountant', 'p6t11-c3-proposer')
    const approverRoleId = await roleFor('hr', 'p6t11-c3-approver')
    await seedPolicy({
      id: 'P6T11CPOLICYNULLDAY000001',
      departmentId: org.openDepartmentId,
      proposerRoleId,
      approverRoleId,
      targetDay: null,
    })

    const { createClosePolicyService } = await import('../../../src/surfaces/workflow/index.js')
    const resolved = await createClosePolicyService().resolveFor(org.openDepartmentId, '2026-06-15')
    expect(
      resolved.target_day_of_month,
      'a NULL target_day_of_month on the landed row falls back to payroll_setting.close_target_day',
    ).toBe(17)
  })

  it('case 4 — update() refuses the same role for both proposer and approver (422)', async () => {
    const org = await seedOrgFixture({ n: 25 })
    const proposerRoleId = await roleFor('payroll_accountant', 'p6t11-c4-proposer')
    const approverRoleId = await roleFor('hr', 'p6t11-c4-approver')
    const { id: actorId } = await seedUser({ login: 'p6t11-c4-actor', realm: 'staff' })
    // The row starts VALID (0605's own `close_policy_proposer_ne_approver` CHECK would
    // refuse an INSERT that already violates it) — `update()`'s own refusal is what
    // this case falsifies, on the PUT that tries to make it invalid.
    await seedPolicy({
      id: 'P6T11CPOLICYUPDATE000001',
      departmentId: org.openDepartmentId,
      proposerRoleId,
      approverRoleId,
    })

    const { createClosePolicyService } = await import('../../../src/surfaces/workflow/index.js')
    const service = createClosePolicyService()

    await expect(
      service.update(
        'P6T11CPOLICYUPDATE000001',
        {
          proposer_role_id: proposerRoleId,
          approver_role_id: proposerRoleId,
          target_day_of_month: 10,
          alert_days_before: 2,
        },
        {
          actorId,
          actorRole: 'payroll_accountant',
          realm: 'staff',
          requestId: 'p6t11-close-policy-update-same-role',
          reason: 'اختبار — نفس الدور للمقترح والمعتمد',
        },
      ),
    ).rejects.toMatchObject({
      status: 422,
      details: { fields: [{ path: 'approver_role_id' }] },
    } satisfies Partial<DomainError>)
  })
})

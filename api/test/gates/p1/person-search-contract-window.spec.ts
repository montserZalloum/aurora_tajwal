import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { allowedPermissions } from '../../authz/matrix.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

describe('A-17 person search contract window', () => {
  let app: TestApp

  beforeAll(async () => { app = await createTestApp() })
  afterAll(async () => { await app?.close() })

  it('matches contracts overlapping the requested dates and department', async () => {
    const org = await seedOrgFixture()
    const ended = await seedPersonFixture({ n: 12871, id: 'G87-PERSON-ENDED', nameAr: 'عامل انتهى عقده' })
    const current = await seedPersonFixture({ n: 12872, id: 'G87-PERSON-CURRENT', nameAr: 'عامل عقده الحالي' })
    const otherDepartment = await seedPersonFixture({ n: 12873, id: 'G87-PERSON-OTHER-DEPT', nameAr: 'عامل القسم الآخر' })

    await seedContractFixture({
      id: 'G87-CONTRACT-ENDED', personId: ended.id, siteId: org.siteId,
      departmentId: org.openDepartmentId, effectiveFrom: '2026-01-01', effectiveTo: '2026-10-01',
    })
    await seedContractFixture({
      id: 'G87-CONTRACT-CURRENT', personId: current.id, siteId: org.siteId,
      departmentId: org.openDepartmentId, effectiveFrom: '2026-10-01',
    })
    await seedContractFixture({
      id: 'G87-CONTRACT-OTHER-DEPT', personId: otherDepartment.id, siteId: org.siteId,
      departmentId: org.closedDepartmentId, effectiveFrom: '2026-01-01', effectiveTo: '2026-10-01',
    })

    const { agent, userAccountId } = await app.asStaffWith(allowedPermissions('hr'))
    await ownerPool().query(
      'DELETE FROM data_scope WHERE user_account_id = $1',
      [userAccountId],
    )
    await ownerPool().query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ('DS-G87-DEPARTMENT-ONLY', $1, 'department', $2, 'seed', DATE '2020-01-01')`,
      [userAccountId, org.openDepartmentId],
    )

    const today = await agent.get('/api/persons').query({
      site: org.siteId,
      department: org.openDepartmentId,
      limit: 100,
    })
    expect(today.status, today.text).toBe(200)
    const todayIds = today.body.rows.map((row: { id: string }) => row.id)
    expect(todayIds).not.toContain(ended.id)
    expect(todayIds).toContain(current.id)

    const inPast = await agent.get('/api/persons').query({
      site: org.siteId,
      department: org.openDepartmentId,
      contract_window_from: '2026-09-01',
      contract_window_to: '2026-09-30',
      limit: 100,
    })

    expect(inPast.status, inPast.text).toBe(200)
    const pastIds = inPast.body.rows.map((row: { id: string }) => row.id)
    expect(pastIds).toContain(ended.id)
    expect(pastIds).not.toContain(current.id)
    expect(pastIds).not.toContain(otherDepartment.id)

    const afterEnd = await agent.get('/api/persons').query({
      site: org.siteId,
      department: org.openDepartmentId,
      contract_window_from: '2026-10-01',
      contract_window_to: '2026-10-31',
      limit: 100,
    })

    expect(afterEnd.status, afterEnd.text).toBe(200)
    const afterEndIds = afterEnd.body.rows.map((row: { id: string }) => row.id)
    expect(afterEndIds).not.toContain(ended.id)
    expect(afterEndIds).toContain(current.id)
    expect(afterEndIds).not.toContain(otherDepartment.id)
  })
})

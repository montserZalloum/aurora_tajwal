import type { ErrorEnvelope } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedContractFixture, seedOrgFixture, type OrgFixture } from '../../fixtures/p1/index.js'
import { seedAssignmentFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/attendance-records.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * PD-626 (QA-163) — `POST /departments/{id}/close` is REFUSED (409
 * `DepartmentHasDependents`, counts per kind in `details`) while live contracts or pattern
 * assignments depend on the department, and when `closed_on` predates records already filed
 * against it (contracts / assignments reaching past it, attendance on or after it). No
 * cascade: a refused close writes nothing.
 *
 * Control: a department whose contract ended ON the close day and whose attendance is
 * all before it closes (201, the POST that writes).
 */
describe('PD-626 · closing a department with dependents is refused', () => {
  let app: TestApp
  let org: OrgFixture

  beforeAll(async () => {
    app = await createTestApp()
  })
  afterAll(async () => {
    await app?.close()
  })
  beforeEach(async () => {
    org = await seedOrgFixture()
  })

  async function close(closedOn: string) {
    const { agent } = await app.asStaff()
    return agent
      .post(`/api/departments/${org.openDepartmentId}/close`)
      .set('Idempotency-Key', `pd626-${closedOn}-${Math.random()}`)
      .send({ closed_on: closedOn, reason: 'انتهاء النشاط — اختبار PD-626' })
  }

  async function closedOnInDb(): Promise<string | null> {
    const { rows } = await ownerPool().query<{ closed_on: string | null }>(
      `SELECT closed_on::text AS closed_on FROM department WHERE id = $1`,
      [org.openDepartmentId],
    )
    return rows[0]?.closed_on ?? null
  }

  it('refuses while a live contract and an active assignment depend on it', async () => {
    const contract = await seedContractFixture({ siteId: org.siteId, departmentId: org.openDepartmentId })
    await seedAssignmentFixture({ employmentContractId: contract.id })

    const response = await close('2026-06-01')
    expect(response.status, response.text).toBe(409)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code).toBe('DepartmentHasDependents')
    expect(envelope.details).toMatchObject({ contracts: 1, assignments: 1, attendance: 0 })
    expect(envelope.message_ar).toContain('عقد')
    expect(await closedOnInDb(), 'a refused close writes nothing').toBeNull()
  })

  it('refuses a closed_on that predates attendance and a contract window', async () => {
    const contract = await seedContractFixture({
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      effectiveTo: '2026-06-01',
    })
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: '2026-05-10',
    })

    const response = await close('2026-05-01')
    expect(response.status, response.text).toBe(409)
    const envelope = response.body as ErrorEnvelope
    expect(envelope.code).toBe('DepartmentHasDependents')
    expect(envelope.details).toMatchObject({ contracts: 1, assignments: 0, attendance: 1 })
    expect(await closedOnInDb()).toBeNull()
  })

  it('control: contract ended on the close day, attendance all before it — closes', async () => {
    const contract = await seedContractFixture({
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      effectiveTo: '2026-06-01',
    })
    await seedAttendanceRecordFixture({
      employmentContractId: contract.id,
      departmentId: org.openDepartmentId,
      entryDate: '2026-05-10',
    })

    const response = await close('2026-06-01')
    expect(response.status, response.text).toBe(201)
    expect(await closedOnInDb()).toBe('2026-06-01')
  })
})

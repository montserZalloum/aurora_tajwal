import type { RequiredHoursResponse, RosterHoursResponse } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  seedAssignmentFixture,
  seedContractFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedPersonFixture,
  seedShiftTypesFixture,
  weekdayMonth,
} from '../fixtures/p2/index.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * R-7 names each row from the row itself. It used to resolve names through `GET /persons`,
 * which answers at most 500 people, so on a site with more than that every person past the
 * cap showed «—» (24 Sep 2026, «خالد يوسف العمري», row 722 of 728). Both projection reads
 * therefore carry the person's `person_name_ar` and `master_job_number` on every row.
 */

const PERIOD = '2026-03'

describe('projection reads · every row names its person (R-7)', () => {
  let app: TestApp
  let agent: Agent
  let person: { id: string; nameAr: string; masterJobNumber: string | null }

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    const shifts = await seedShiftTypesFixture()
    const org = await seedOrgFixture({ n: 1 })
    person = await seedPersonFixture({ n: 1, nameAr: 'خالد يوسف العمري' })
    const contract = await seedContractFixture({
      n: 1,
      personId: person.id,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      workPackageId: org.workPackageId,
      effectiveFrom: '2026-01-01',
    })
    const pattern = await seedPatternFixture({
      n: 1,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      code: 'F12-1',
      nameAr: 'يوميات ١٢ ساعة',
      days: weekdayMonth(PERIOD, { hours: 12, shiftTypeId: shifts.dailyId }),
    })
    await seedAssignmentFixture({ n: 1, employmentContractId: contract.id, rosterPatternId: pattern.id, validFrom: '2026-03-01' })
    ;({ agent } = await app.asStaff())
  })

  for (const path of ['/api/required-hours', '/api/roster-hours'] as const) {
    it(`${path}: the row carries the person's name and job number`, async () => {
      const response = await agent.get(`${path}?period=${PERIOD}`)
      expect(response.status, response.text).toBe(200)
      const rows = (response.body as { rows: (RequiredHoursResponse | RosterHoursResponse)[] }).rows
      expect(rows, 'one contract, one row').toHaveLength(1)
      expect(rows[0]).toMatchObject({
        person_id: person.id,
        person_name_ar: 'خالد يوسف العمري',
        master_job_number: person.masterJobNumber,
      })
      expect(person.masterJobNumber, 'the fixture assigns a job number').not.toBeNull()
    })
  }
})

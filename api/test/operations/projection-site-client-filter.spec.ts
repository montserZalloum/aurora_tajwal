import type { RequiredHoursResponse, RosterHoursResponse } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  seedAssignmentFixture,
  seedContractFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  weekdayMonth,
} from '../fixtures/p2/index.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * R-7 «عرض المطلوب» narrows its population by العميل / الموقع — `site` and `client` on
 * `GET /required-hours` and `GET /roster-hours`. Two clients, one site and one contract
 * each: a filter naming one must answer that one contract alone, and the envelope's
 * `total_row_count` and totals must describe the filtered set, not the whole month.
 */

const PERIOD = '2026-03'

type Side = { clientId: string; siteId: string; contractId: string }

async function buildSide(n: number, dailyId: string): Promise<Side> {
  const org = await seedOrgFixture({ n })
  const contract = await seedContractFixture({
    n,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    workPackageId: org.workPackageId,
    effectiveFrom: '2026-01-01',
  })
  const pattern = await seedPatternFixture({
    n,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    code: `F12-${n}`,
    nameAr: 'يوميات ١٢ ساعة',
    days: weekdayMonth(PERIOD, { hours: 12, shiftTypeId: dailyId }),
  })
  await seedAssignmentFixture({ n, employmentContractId: contract.id, rosterPatternId: pattern.id, validFrom: '2026-03-01' })
  return { clientId: org.clientId, siteId: org.siteId, contractId: contract.id }
}

async function contractsOf(agent: Agent, path: '/api/required-hours' | '/api/roster-hours', filter: string): Promise<string[]> {
  const response = await agent.get(`${path}?period=${PERIOD}&${filter}`)
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: (RequiredHoursResponse | RosterHoursResponse)[]; total_row_count: number }
  expect(body.total_row_count, 'the count is over the FILTERED set').toBe(body.rows.length)
  return body.rows.map((row) => row.employment_contract_id).toSorted()
}

describe('projection reads · site and client filters (R-7)', () => {
  let app: TestApp
  let agent: Agent
  let a: Side
  let b: Side

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    const shifts = await seedShiftTypesFixture()
    a = await buildSide(1, shifts.dailyId)
    b = await buildSide(2, shifts.dailyId)
    ;({ agent } = await app.asStaff())
  })

  for (const path of ['/api/required-hours', '/api/roster-hours'] as const) {
    it(`${path}: no filter answers both clients' contracts`, async () => {
      expect(await contractsOf(agent, path, '')).toEqual([a.contractId, b.contractId].toSorted())
    })

    it(`${path}: site= answers only that site's contract`, async () => {
      expect(await contractsOf(agent, path, `site=${a.siteId}`)).toEqual([a.contractId])
      expect(await contractsOf(agent, path, `site=${b.siteId}`)).toEqual([b.contractId])
    })

    it(`${path}: client= answers only the contracts on that client's sites`, async () => {
      expect(await contractsOf(agent, path, `client=${a.clientId}`)).toEqual([a.contractId])
      expect(await contractsOf(agent, path, `client=${b.clientId}`)).toEqual([b.contractId])
    })

    it(`${path}: a site of another client under client= answers nothing`, async () => {
      expect(await contractsOf(agent, path, `client=${a.clientId}&site=${b.siteId}`)).toEqual([])
    })
  }

  it('the required totals follow the filter', async () => {
    const all = await agent.get(`/api/required-hours?period=${PERIOD}`)
    const one = await agent.get(`/api/required-hours?period=${PERIOD}&client=${a.clientId}`)
    const total = (r: typeof all) => (r.body as { totals: { required_seconds_total: number } }).totals.required_seconds_total
    expect(total(one)).toBeGreaterThan(0)
    expect(total(all)).toBe(total(one) * 2)
  })
})

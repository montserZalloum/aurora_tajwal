import type { VarianceRow } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fixtureId } from '../fixtures/p0/index.js'
import { seedOrgFixture } from '../fixtures/p1/index.js'
import {
  MAY,
  MAY_PH_BLOCK,
  seedAssignmentFixture,
  seedContractFixture,
  seedDeclarationFixture,
  seedPatternFixture,
  weekdayMonth,
} from '../fixtures/p2/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * `GET /roster-variance?client=&site=` — R-10's scope. A department belongs to one site and
 * a site to one client (migration 0101), so both filters are predicates on the department
 * and must narrow BOTH sides alike: the client's declaration and payroll's employed crew.
 *
 * The world is three departments ALL called «التعبئة», in May 2026:
 *
 *   client 1, site 1  — declares 5, employs 1
 *   client 1, site 1b — declares 3, employs 2
 *   client 2, site 2  — declares 11, employs 4
 *
 * Every head count is distinct, so any row or total that mixes two of them is a number no
 * single department holds. The name is the same on purpose: without its site a row is one
 * of three indistinguishable lines.
 */

const PACKING_AR = 'التعبئة'

/** 8 h a day, Friday and Saturday rest, the corpus PH block laid over it: 168 h. */
const EIGHT_HOUR_ROSTER_SECONDS = 604_800

type World = {
  client1: string
  client2: string
  site1: string
  site1b: string
  site2: string
  dept1: string
  dept1b: string
  dept2: string
}

type VarianceList = { rows: VarianceRow[]; total_row_count: number; totals: Record<string, number> }

async function seedSite(n: number, clientId: string, code: string, nameAr: string): Promise<string> {
  const id = fixtureId('STEV', n)
  await ownerPool().query(
    `INSERT INTO site (id, client_id, code, name_ar, name_en, created_by)
     VALUES ($1, $2, $3, $4, $3, 'fixture')`,
    [id, clientId, code, nameAr],
  )
  return id
}

async function seedDepartment(n: number, siteId: string, code: string): Promise<string> {
  const id = fixtureId('DEPTS', n)
  await ownerPool().query(
    `INSERT INTO department (id, site_id, series_id, name_ar, opened_on, created_by)
     VALUES ($1, $2, $3, $4, '2026-01-01'::date, 'fixture')`,
    [id, siteId, code, PACKING_AR],
  )
  return id
}

/** One department's two sides: `declared` heads on «8*1», `employed` contracts on the 8-hour roster. */
async function staff(options: {
  n: number
  siteId: string
  departmentId: string
  commercialContractId: string
  declared: number
  employed: number
}) {
  const pattern = await seedPatternFixture({
    n: options.n,
    code: `ROS-8-${options.n}`,
    nameAr: 'ثماني ساعات',
    siteId: options.siteId,
    departmentId: options.departmentId,
    days: weekdayMonth(MAY, { hours: 8, restWeekdays: [5, 6], publicHolidays: MAY_PH_BLOCK }),
  })
  for (let i = 0; i < options.employed; i++) {
    const n = options.n * 10 + i
    const contract = await seedContractFixture({
      n,
      siteId: options.siteId,
      departmentId: options.departmentId,
      effectiveFrom: '2026-01-01',
    })
    await seedAssignmentFixture({
      n,
      employmentContractId: contract.id,
      rosterPatternId: pattern.id,
      validFrom: '2026-05-01',
    })
  }
  await seedDeclarationFixture({
    n: options.n,
    commercialContractId: options.commercialContractId,
    departmentId: options.departmentId,
    period: MAY,
    rows: [{ declaredShiftCode: 'D8', dutyString: '8*1', declaredHeadcount: options.declared, mappedPatternId: pattern.id }],
  })
}

async function buildWorld(): Promise<World> {
  const org1 = await seedOrgFixture({ n: 1 })
  const org2 = await seedOrgFixture({ n: 2 })
  const site1b = await seedSite(1, org1.clientId, 'STE-V-1B', 'موقع الجنوب')
  // Same code as org 1's own «التعبئة» — codes are unique per SITE, not across the estate.
  const dept1b = await seedDepartment(1, site1b, 'DEP-1-A')

  await staff({ n: 1, siteId: org1.siteId, departmentId: org1.openDepartmentId, commercialContractId: org1.commercialContractId, declared: 5, employed: 1 })
  await staff({ n: 2, siteId: site1b, departmentId: dept1b, commercialContractId: org1.commercialContractId, declared: 3, employed: 2 })
  await staff({ n: 3, siteId: org2.siteId, departmentId: org2.openDepartmentId, commercialContractId: org2.commercialContractId, declared: 11, employed: 4 })

  return {
    client1: org1.clientId,
    client2: org2.clientId,
    site1: org1.siteId,
    site1b,
    site2: org2.siteId,
    dept1: org1.openDepartmentId,
    dept1b,
    dept2: org2.openDepartmentId,
  }
}

describe('GET /roster-variance · client and site narrow both sides', () => {
  let app: TestApp
  let agent: Agent
  let world: World

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  async function variance(query: Record<string, string>): Promise<VarianceList> {
    const response = await agent.get('/api/roster-variance').query({ period: MAY, ...query })
    expect(response.status, response.text).toBe(200)
    return response.body as VarianceList
  }

  const heads = (list: VarianceList) =>
    Object.fromEntries(list.rows.map((row) => [row.department_id, [row.declared_heads, row.employed_heads]]))

  it('reads one client’s departments across its sites, and none of the other client’s', async () => {
    const list = await variance({ client: world.client1 })

    expect(heads(list), 'client 1 holds two «التعبئة» and client 2’s must not join them').toEqual({
      [world.dept1]: [5, 1],
      [world.dept1b]: [3, 2],
    })
    expect(list.total_row_count).toBe(2)
    expect(list.totals['declared_heads'], '5 + 3, never + 11').toBe(8)
    expect(list.totals['employed_heads'], '1 + 2, never + 4').toBe(3)
    expect(list.totals['roster_seconds']).toBe(3 * EIGHT_HOUR_ROSTER_SECONDS)

    const other = await variance({ client: world.client2 })
    expect(heads(other)).toEqual({ [world.dept2]: [11, 4] })
    expect(other.totals['employed_heads']).toBe(4)
  })

  it('narrows to one site on BOTH sides — the declaration and the crew', async () => {
    const list = await variance({ client: world.client1, site: world.site1b })

    expect(list.rows).toHaveLength(1)
    const row = list.rows[0]
    expect(row?.department_id).toBe(world.dept1b)
    expect(row?.declared_heads, 'the declared side kept another site’s heads').toBe(3)
    expect(row?.employed_heads, 'the employed side kept another site’s crew').toBe(2)
    expect(row?.roster_seconds).toBe(2 * EIGHT_HOUR_ROSTER_SECONDS)
    expect(list.totals['employed_heads']).toBe(2)
  })

  it('composes: a site of another client answers nothing, not that site', async () => {
    const list = await variance({ client: world.client2, site: world.site1b })
    expect(list.rows).toEqual([])
    expect(list.total_row_count).toBe(0)
    expect(list.totals['declared_heads']).toBe(0)
    expect(list.totals['employed_heads']).toBe(0)
  })

  it('names each department’s site, so three «التعبئة» are three different lines', async () => {
    const list = await variance({})

    expect(list.rows.map((row) => row.department_name_ar)).toEqual([PACKING_AR, PACKING_AR, PACKING_AR])
    const siteOf = Object.fromEntries(list.rows.map((row) => [row.department_id, row.site_id]))
    expect(siteOf).toEqual({ [world.dept1]: world.site1, [world.dept1b]: world.site1b, [world.dept2]: world.site2 })
    expect(new Set(list.rows.map((row) => row.site_name_ar)).size, 'two rows share a site name').toBe(3)
    expect(list.rows.find((row) => row.department_id === world.dept1b)?.site_name_ar).toBe('موقع الجنوب')
  })
})

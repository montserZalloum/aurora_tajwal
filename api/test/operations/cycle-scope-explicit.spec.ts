import type { CreateCycleInput, CycleRow, GenerateSummary } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedOrgFixture, type OrgFixture } from '../fixtures/p1/index.js'
import { seedShiftTypesFixture, type ShiftTypesFixture } from '../fixtures/p2/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * Q-28 — a cycle's scope is a choice, never a default.
 *
 * R-2 used to post no `scope_department_id` at all and the contract defaulted it to null, so
 * every cycle made on screen became site-wide whether anybody meant it or not, and every
 * pattern generated from it followed (NUR's maintenance cycle, 2026-09-23). Now the key is
 * required: a department of the cycle's site, or `null` sent on purpose for «كل أقسام الموقع».
 *
 * What this file pins:
 *   - omitting the scope is a 422, not a site-wide cycle;
 *   - a department scope survives create → generate (yearly plan) → slices, row for row;
 *   - an explicit site-wide scope survives the same path as null;
 *   - a department of ANOTHER site is refused (the foreign key alone would accept it);
 *   - once patterns were generated, the scope is fixed — moving the cycle would strand them.
 */

type World = { org: OrgFixture; other: OrgFixture; shifts: ShiftTypesFixture }

function cycleBody(world: World, scope: string | null, code = 'CY-SCOPE'): CreateCycleInput {
  return {
    scope_site_id: world.org.siteId,
    scope_department_id: scope,
    code,
    name_ar: 'دورة النطاق',
    name_en: null,
    cycle_length_days: 8,
    boundary_day: null,
    anchor_date: '2026-01-01',
    shift_sequence: [
      { shift_type_id: world.shifts.dailyId, days: 4 },
      { shift_type_id: null, days: 4 },
    ],
    transition_day_rule: 'split_at_handover',
  }
}

async function createCycle(agent: Agent, body: object): Promise<CycleRow> {
  const response = await agent.post('/api/cycles').send(body)
  expect(response.status, response.text).toBe(201)
  return response.body as CycleRow
}

async function generateYearly(agent: Agent, cycleId: string): Promise<string> {
  const response = await agent.post(`/api/cycles/${cycleId}/generate`).send({
    from: '2026-01-01',
    to: '2026-03-31',
    period_kind: 'yearly_plan',
    crew_offsets: [0],
    pattern_codes: ['SCOPE-A'],
  })
  expect([200, 201], response.text).toContain(response.status)
  return (response.body as GenerateSummary).patterns[0]!.roster_pattern_id
}

async function slice(agent: Agent, yearlyId: string): Promise<void> {
  const response = await agent.post(`/api/patterns/${yearlyId}/slices`).send({ months: ['2026-01', '2026-02'] })
  expect([200, 201], response.text).toContain(response.status)
}

/** The yearly plan and every slice cut from it, with the scope each one was filed under. */
async function scopesOfLineage(yearlyId: string): Promise<{ period_kind: string; scope_department_id: string | null }[]> {
  const { rows } = await ownerPool().query<{ period_kind: string; scope_department_id: string | null }>(
    `SELECT period_kind, scope_department_id
       FROM roster_pattern
      WHERE (id = $1 OR sliced_from_pattern_id = $1) AND retired_at IS NULL
      ORDER BY period_kind, period_start`,
    [yearlyId],
  )
  return rows
}

function fieldCodes(body: unknown): string[] {
  const fields = (body as { details?: { fields?: { path: string; code: string }[] } }).details?.fields ?? []
  return fields.filter((f) => f.path === 'scope_department_id').map((f) => f.code)
}

describe('Q-28 · a cycle states its scope and its patterns keep it', () => {
  let app: TestApp
  let agent: Agent
  let world: World

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    const org = await seedOrgFixture()
    const other = await seedOrgFixture({ n: 2 })
    const shifts = await seedShiftTypesFixture()
    world = { org, other, shifts }
    agent = (await app.asStaff()).agent
  })

  it('refuses a cycle that does not say which scope it is for', async () => {
    const { scope_department_id: _omitted, ...unscoped } = cycleBody(world, null)
    const response = await agent.post('/api/cycles').send(unscoped)
    expect(response.status, response.text).toBe(422)
    const { rows } = await ownerPool().query('SELECT 1 FROM cycle_definition WHERE code = $1', ['CY-SCOPE'])
    expect(rows, 'nothing is written for a cycle with no stated scope').toHaveLength(0)
  })

  it('keeps a department scope on the cycle, its yearly plan and every slice', async () => {
    const cycle = await createCycle(agent, cycleBody(world, world.org.openDepartmentId))
    expect(cycle.scope_department_id).toBe(world.org.openDepartmentId)

    const yearlyId = await generateYearly(agent, cycle.id)
    await slice(agent, yearlyId)

    const lineage = await scopesOfLineage(yearlyId)
    // The premise: a yearly plan and two slices exist, so "all of them" is not vacuous.
    expect(lineage.map((row) => row.period_kind)).toEqual(['monthly_slice', 'monthly_slice', 'yearly_plan'])
    for (const row of lineage) expect(row.scope_department_id).toBe(world.org.openDepartmentId)
  })

  it('keeps an explicit site-wide scope as null through the same path', async () => {
    const cycle = await createCycle(agent, cycleBody(world, null))
    expect(cycle.scope_department_id).toBeNull()

    const yearlyId = await generateYearly(agent, cycle.id)
    await slice(agent, yearlyId)

    const lineage = await scopesOfLineage(yearlyId)
    expect(lineage).toHaveLength(3)
    for (const row of lineage) expect(row.scope_department_id).toBeNull()
  })

  it('refuses a department that belongs to another site', async () => {
    const response = await agent.post('/api/cycles').send(cycleBody(world, world.other.openDepartmentId))
    expect(response.status, response.text).toBe(422)
    expect(fieldCodes(response.body)).toEqual(['department_not_in_site'])
  })

  it('lets a cycle change scope before generation and fixes it after', async () => {
    const cycle = await createCycle(agent, cycleBody(world, null))

    // Nothing generated yet: correcting the scope is still an edit.
    const corrected = await agent.put(`/api/cycles/${cycle.id}`).send(cycleBody(world, world.org.openDepartmentId))
    expect(corrected.status, corrected.text).toBe(200)
    expect((corrected.body as CycleRow).scope_department_id).toBe(world.org.openDepartmentId)

    await generateYearly(agent, cycle.id)

    const moved = await agent.put(`/api/cycles/${cycle.id}`).send(cycleBody(world, null))
    expect(moved.status, moved.text).toBe(422)
    expect(fieldCodes(moved.body)).toEqual(['cycle_scope_locked'])

    // An edit that keeps the scope — the sequence editor's save — still goes through.
    const sameScope = await agent
      .put(`/api/cycles/${cycle.id}`)
      .send({ ...cycleBody(world, world.org.openDepartmentId), transition_day_rule: 'enforced_rest' })
    expect(sameScope.status, sameScope.text).toBe(200)
  })
})

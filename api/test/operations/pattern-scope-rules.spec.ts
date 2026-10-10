import type { CycleRow, GenerateSummary, PatternRow } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { ulid } from 'ulid'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { today } from '../../src/platform/time.js'
import { seedOrgFixture, type OrgFixture } from '../fixtures/p1/index.js'
import {
  seedAssignmentFixture,
  seedContractFixture,
  seedDeclarationFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  seedSpecialPeriodFixture,
  type DaySpec,
  type ShiftTypesFixture,
} from '../fixtures/p2/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * PD-503 — `scope_department_id = null` is SITE-WIDE, and a pattern's department is its
 * SCOPE, never the worker's. One world, every place that used to read it inconsistently:
 *
 *   - the المطلوب walk (0311): a department special period follows the WORKER's department;
 *   - the special-period refresh trigger (0311): the same pairs are queued;
 *   - the assignment guard (0311): a pattern of another site or another department is refused;
 *   - `PUT …/mapping`: a declaration maps only onto its department's or its site's patterns;
 *   - `POST/PUT /patterns`: the scope is stated, of the site, and not moved under its segments;
 *   - `GET /patterns` and `GET /cycles` `?department=`: own + site-wide, never another's;
 *   - flip preview: the new pattern has to fit every contract it moves.
 *
 * The site has two departments, A («التعبئة», the org fixture's open one) and B (made here),
 * with worker A in A and worker B in B.
 */

const MARCH = '2026-03'

/** A day next month — a flip is forward-only (PD-79), so it is never a fixed date. */
function nextMonthDay8(): string {
  const [year, month] = today().split('-').map(Number)
  const next = new Date(Date.UTC(year!, month!, 8))
  return next.toISOString().slice(0, 10)
}
const HOUR = 3600

/** 1–5 March, eight hours each: 40 h, so ×0.5 is an unmistakable 20 h. */
const MARCH_DAYS: DaySpec[] = [1, 2, 3, 4, 5].map((day) => ({
  date: `2026-03-0${day}`,
  day_kind: 'work',
  seconds: 8 * HOUR,
}))

type World = {
  org: OrgFixture
  other: OrgFixture
  shifts: ShiftTypesFixture
  deptA: string
  deptB: string
  workerA: string
  workerB: string
  siteWide: string
  patternA: string
  patternB: string
  otherSite: string
}

async function seedDepartment(siteId: string, code: string, nameAr: string): Promise<string> {
  const id = ulid()
  await ownerPool().query(
    `INSERT INTO department (id, legal_entity_id, site_id, series_id, name_ar, opened_on, created_by)
     SELECT $1, s.legal_entity_id, s.id, $3, $4, '2026-01-01', 'fixture' FROM site s WHERE s.id = $2`,
    [id, siteId, code, nameAr],
  )
  return id
}

async function buildWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const other = await seedOrgFixture({ n: 2 })
  const shifts = await seedShiftTypesFixture()
  const deptA = org.openDepartmentId
  const deptB = await seedDepartment(org.siteId, 'SCOPE-B', 'قسم ب')
  const workerA = (await seedContractFixture({ n: 1, siteId: org.siteId, departmentId: deptA })).id
  const workerB = (await seedContractFixture({ n: 2, siteId: org.siteId, departmentId: deptB })).id
  const pattern = async (n: number, code: string, siteId: string, departmentId: string | null) =>
    (await seedPatternFixture({
      n, code, siteId, departmentId, nameAr: code,
      periodKind: 'date_range', periodStart: '2026-03-01', periodEnd: '2027-12-31', days: MARCH_DAYS,
    })).id
  return {
    org, other, shifts, deptA, deptB, workerA, workerB,
    siteWide: await pattern(11, 'SITEWIDE', org.siteId, null),
    patternA: await pattern(12, 'ONLY-A', org.siteId, deptA),
    patternB: await pattern(13, 'ONLY-B', org.siteId, deptB),
    otherSite: await pattern(14, 'OTHER-SITE', other.siteId, null),
  }
}

/** The payroll face's المطلوب for one contract in March, straight from the walk. */
async function requiredInMarch(contractId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ required_seconds: number }>(
    `SELECT required_seconds FROM rostering_projection_walk(ARRAY[$1]::text[], ARRAY[$2]::text[])
      WHERE face = 'payroll'`,
    [contractId, MARCH],
  )
  return rows[0]!.required_seconds
}

function fieldCodes(body: unknown, path: string): string[] {
  const fields = (body as { details?: { fields?: { path: string; code: string }[] } }).details?.fields ?? []
  return fields.filter((field) => field.path === path).map((field) => field.code)
}

describe('PD-503 · a pattern’s department is a scope, a worker’s department is a fact', () => {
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
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  describe('المطلوب and its refresh queue follow the worker’s department', () => {
    it('gives department A’s special period to A’s worker on a site-wide pattern, and not to B’s', async () => {
      await seedAssignmentFixture({ n: 1, employmentContractId: world.workerA, rosterPatternId: world.siteWide, validFrom: '2026-03-01' })
      await seedAssignmentFixture({ n: 2, employmentContractId: world.workerB, rosterPatternId: world.siteWide, validFrom: '2026-03-01' })
      // Premise: both on the same 40 h before any window exists.
      expect(await requiredInMarch(world.workerA)).toBe(40 * HOUR)
      expect(await requiredInMarch(world.workerB)).toBe(40 * HOUR)

      await ownerPool().query('DELETE FROM rostering_projection_refresh_queue')
      await seedSpecialPeriodFixture({
        scopeKind: 'department', scopeRef: world.deptA,
        validFrom: '2026-03-01', validTo: '2026-03-06', adjustValue: '0.5000',
      })

      expect(await requiredInMarch(world.workerA), 'A’s worker lost department A’s window').toBe(20 * HOUR)
      expect(await requiredInMarch(world.workerB), 'B’s worker took department A’s window').toBe(40 * HOUR)

      const { rows } = await ownerPool().query<{ employment_contract_id: string }>(
        'SELECT employment_contract_id FROM rostering_projection_refresh_queue WHERE period = $1',
        [MARCH],
      )
      expect(rows.map((row) => row.employment_contract_id)).toEqual([world.workerA])
    })
  })

  describe('a segment’s pattern fits its contract (assignment guard)', () => {
    const put = (contractId: string, departmentId: string, patternId: string) =>
      agent.put('/api/assignments').send({
        employment_contract_id: contractId,
        department_id: departmentId,
        roster_pattern_id: patternId,
        valid_from: '2026-03-01',
        valid_to: null,
        reason: 'إسناد',
      })

    it('refuses another department’s pattern and another site’s, with a field error', async () => {
      for (const patternId of [world.patternA, world.otherSite]) {
        const response = await put(world.workerB, world.deptB, patternId)
        expect(response.status, response.text).toBe(422)
        expect(fieldCodes(response.body, 'roster_pattern_id')).toEqual(['pattern_scope_mismatch'])
      }
    })

    it('accepts the worker’s own department pattern and the site-wide one', async () => {
      expect((await put(world.workerB, world.deptB, world.patternB)).status).toBeLessThan(300)
      expect((await put(world.workerA, world.deptA, world.siteWide)).status).toBeLessThan(300)
    })
  })

  describe('a declared code maps only onto a pattern its department may use', () => {
    it('refuses another department’s and another site’s pattern; accepts the site-wide one', async () => {
      const { ids } = await seedDeclarationFixture({
        commercialContractId: world.org.commercialContractId,
        departmentId: world.deptA,
        period: MARCH,
        rows: [{ declaredShiftCode: 'M', declaredHeadcount: 2 }],
      })
      const map = (patternId: string) =>
        agent.put(`/api/client-roster-declarations/${ids[0]}/mapping`).send({ mapped_pattern_id: patternId })

      for (const patternId of [world.patternB, world.otherSite]) {
        const response = await map(patternId)
        expect(response.status, response.text).toBe(422)
        expect(fieldCodes(response.body, 'mapped_pattern_id')).toEqual(['pattern_scope_mismatch'])
      }
      expect((await map(world.siteWide)).status).toBe(200)
      expect((await map(world.patternA)).status).toBe(200)
    })
  })

  describe('POST/PUT /patterns state a scope of the site and do not move it under its segments', () => {
    const body = (world: World, scope: string | null, siteId = world.org.siteId) => ({
      scope_site_id: siteId,
      scope_department_id: scope,
      code: 'AUTHORED',
      name_ar: 'نمط مؤلَّف',
      name_en: null,
      period_kind: 'date_range',
      period_start: '2026-03-01',
      period_end: '2026-03-31',
      person_id: null,
    })

    it('refuses a pattern with no stated scope, and a department of another site', async () => {
      const { scope_department_id: _omitted, ...unscoped } = body(world, null)
      expect((await agent.post('/api/patterns').send(unscoped)).status).toBe(422)

      const foreign = await agent.post('/api/patterns').send(body(world, world.other.openDepartmentId))
      expect(foreign.status, foreign.text).toBe(422)
      expect(fieldCodes(foreign.body, 'scope_department_id')).toEqual(['department_not_in_site'])

      expect((await agent.post('/api/patterns').send(body(world, null))).status).toBe(201)
    })

    it('refuses moving an authored pattern to a department its segments are not in', async () => {
      await seedAssignmentFixture({ n: 1, employmentContractId: world.workerA, rosterPatternId: world.siteWide, validFrom: '2026-03-01' })
      const current = (await agent.get(`/api/patterns/${world.siteWide}`)).body as PatternRow
      const moved = await agent.put(`/api/patterns/${world.siteWide}`).send({
        ...body(world, world.deptB),
        code: current.code,
        name_ar: current.name_ar,
        period_start: current.period_start,
        period_end: current.period_end,
      })
      expect(moved.status, moved.text).toBe(422)
      expect(fieldCodes(moved.body, 'scope_department_id')).toEqual(['pattern_scope_in_use'])
    })

    it('refuses moving a generated pattern away from its cycle’s scope', async () => {
      const cycle = (await agent.post('/api/cycles').send({
        scope_site_id: world.org.siteId,
        scope_department_id: null,
        code: 'CY-GEN',
        name_ar: 'دورة',
        name_en: null,
        cycle_length_days: 2,
        boundary_day: null,
        anchor_date: '2026-03-01',
        shift_sequence: [{ shift_type_id: world.shifts.officeId, days: 1 }, { shift_type_id: null, days: 1 }],
        transition_day_rule: 'split_at_handover',
      })).body as CycleRow
      const summary = (await agent.post(`/api/cycles/${cycle.id}/generate`).send({
        from: '2026-03-01', to: '2026-03-31', period_kind: 'date_range', crew_offsets: [0], pattern_codes: ['GEN-A'],
      })).body as GenerateSummary
      const generated = (await agent.get(`/api/patterns/${summary.patterns[0]!.roster_pattern_id}`)).body as PatternRow

      const moved = await agent.put(`/api/patterns/${generated.id}`).send({
        ...body(world, world.deptA),
        code: generated.code,
        name_ar: generated.name_ar,
        period_start: generated.period_start,
        period_end: generated.period_end,
      })
      expect(moved.status, moved.text).toBe(422)
      expect(fieldCodes(moved.body, 'scope_department_id')).toEqual(['generated_pattern_scope'])
    })
  })

  describe('?department= lists what the department may use', () => {
    it('GET /patterns: its own and the site-wide ones, never another department’s or site’s', async () => {
      const response = await agent.get('/api/patterns').query({ department: world.deptA, period: MARCH })
      expect(response.status, response.text).toBe(200)
      const codes = (response.body as { rows: PatternRow[] }).rows.map((row) => row.code).toSorted()
      expect(codes).toEqual(['ONLY-A', 'SITEWIDE'])
    })

    it('GET /cycles: its own and the site-wide ones', async () => {
      const cycle = (code: string, scope: string | null) => agent.post('/api/cycles').send({
        scope_site_id: world.org.siteId,
        scope_department_id: scope,
        code,
        name_ar: code,
        name_en: null,
        cycle_length_days: 2,
        boundary_day: null,
        anchor_date: '2026-03-01',
        shift_sequence: [{ shift_type_id: world.shifts.officeId, days: 1 }, { shift_type_id: null, days: 1 }],
        transition_day_rule: 'split_at_handover',
      })
      await cycle('CY-SITE', null)
      await cycle('CY-A', world.deptA)
      await cycle('CY-B', world.deptB)

      const response = await agent.get('/api/cycles').query({ department: world.deptA })
      const codes = (response.body as { rows: CycleRow[] }).rows.map((row) => row.code).toSorted()
      expect(codes).toEqual(['CY-A', 'CY-SITE'])
    })
  })

  describe('a flip’s new pattern fits every contract it moves', () => {
    it('refuses a department pattern for a site flip that moves another department too', async () => {
      await seedAssignmentFixture({ n: 1, employmentContractId: world.workerA, rosterPatternId: world.siteWide, validFrom: '2026-03-01' })
      await seedAssignmentFixture({ n: 2, employmentContractId: world.workerB, rosterPatternId: world.siteWide, validFrom: '2026-03-01' })

      const response = await agent.post('/api/flips?preview=true').send({
        scope_kind: 'site',
        scope_ref: world.org.siteId,
        effective_from: nextMonthDay8(),
        new_pattern_id: world.patternA,
        transition_day_rule: 'split_at_handover',
        reason: 'قلب لقسم واحد',
        compensation_allowance_rule_id: null,
      })
      expect(response.status, response.text).toBe(422)
      expect(fieldCodes(response.body, 'new_pattern_id')).toEqual(['pattern_scope_mismatch'])
    })
  })
})

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createClassificationRunner } from '../../../src/operations/classification/index.js'
import { seedContractFixture, seedOrgFixture, seedPersonFixture } from '../../fixtures/p1/index.js'
import { seedRosterCoverFixture } from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer } from '../../fixtures/p3/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const PERIOD = '2026-05'
const EDIT_DATE = '2026-05-20'
const HOURS = 8 * 60 * 60
const CTX = {
  actorId: 'p4-pattern-day-refresh',
  actorRole: 'system',
  realm: 'staff' as const,
  requestId: 'p4-pattern-day-refresh',
}

type PatternWorld = {
  agent: Awaited<ReturnType<TestApp['asStaff']>>['agent']
  contractId: string
  departmentId: string
  personId: string
  patternId: string
  patternIdsByPeriod: ReadonlyMap<string, string>
  recordId: string
}

let app: TestApp

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

beforeEach(async () => {
  await app.asStaff()
})

async function seedPatternWorld(n: number, periods: readonly string[] = [PERIOD]): Promise<PatternWorld> {
  const session = await app.asStaff()
  const org = await seedOrgFixture()
  const person = await seedPersonFixture({ n })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
  })
  let patternId = ''
  const patternIdsByPeriod = new Map<string, string>()
  for (const period of periods) {
    const cover = await seedRosterCoverFixture({
      contractIds: [contract.id],
      period,
      hours: 8,
      restWeekdays: [],
    })
    patternIdsByPeriod.set(period, cover.patternId)
    if (period === PERIOD || patternId === '') patternId = cover.patternId
  }
  await seedAttendanceRecordFixture({
    employmentContractId: contract.id,
    departmentId: org.openDepartmentId,
    entryDate: EDIT_DATE,
    deviceSeconds: HOURS,
    payableSeconds: HOURS,
    timesUnknown: true,
  })
  await seedAttendanceRuleLayer()
  await createClassificationRunner().run({ scope: 'person', ref: person.id, period: PERIOD }, CTX)
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM attendance_record WHERE employment_contract_id = $1 AND entry_date = $2::date`,
    [contract.id, EDIT_DATE],
  )
  const recordId = rows[0]?.id
  if (!recordId) throw new Error(`pattern fixture did not create attendance for ${EDIT_DATE}`)
  return {
    agent: session.agent,
    contractId: contract.id,
    departmentId: org.openDepartmentId,
    personId: person.id,
    patternId,
    patternIdsByPeriod,
    recordId,
  }
}

async function putRestDay(world: PatternWorld, patternId = world.patternId, date = EDIT_DATE) {
  return world.agent.put(`/api/patterns/${patternId}/days`).send({
    days: [{ date, day_kind: 'rest', seconds: 0, shift_type_id: null }],
  })
}

async function kindFor(patternId: string, date: string): Promise<string | undefined> {
  const { rows } = await ownerPool().query<{ day_kind: string }>(
    `SELECT day_kind FROM pattern_day WHERE roster_pattern_id = $1 AND date = $2::date`,
    [patternId, date],
  )
  return rows[0]?.day_kind
}

describe('PUT /patterns/:id/days · classification freshness and frozen roster governance', () => {
  it('drains the changed contract-month and leaves coverage complete for T-1/T-4 and their gates', async () => {
    const world = await seedPatternWorld(8401)
    const response = await putRestDay(world)
    expect(response.status).toBe(200)

    const { rows: classified } = await ownerPool().query<{ roster_day_kind: string }>(
      `SELECT roster_day_kind FROM day_classification WHERE attendance_record_id = $1`,
      [world.recordId],
    )
    expect(classified[0]?.roster_day_kind).toBe('rest')

    const { rows: runs } = await ownerPool().query<{ trigger_kind: string; period: string }>(
      `SELECT trigger_kind, period FROM classification_run
        WHERE trigger_kind = 'roster_change' AND scope_ref = $1 AND period = $2`,
      [world.contractId, PERIOD],
    )
    expect(runs.length, 'the pattern-day write must create its roster_change evidence').toBeGreaterThan(0)

    const { rows: coverage } = await ownerPool().query<{
      records: number; classified: number; missing: number; stale: number; halted: number
    }>(
      `SELECT records, classified, missing, stale, halted
         FROM classification_coverage(ARRAY[$1]::text[], $2::date, $3::date)`,
      [world.contractId, `${PERIOD}-01`, `${PERIOD}-31`],
    )
    expect(coverage[0]).toEqual({ records: 1, classified: 1, missing: 0, stale: 0, halted: 0 })

    // Billing and close read this same SQL gap function; a normally drained roster edit
    // must leave neither gate waiting for a manual T-1/T-4 recovery action.
    const { rows: gaps } = await ownerPool().query(
      `SELECT attendance_record_id FROM classification_coverage_gaps(
         ARRAY[$1]::text[], $2::date, $3::date)`,
      [world.contractId, `${PERIOD}-01`, `${PERIOD}-31`],
    )
    expect(gaps).toHaveLength(0)
  })

  it('refuses a changed proposed-month roster with PeriodProposed and rolls the pattern day back', async () => {
    const world = await seedPatternWorld(8402)
    await seedAccountingPeriodFixture({
      departmentId: world.departmentId,
      yearMonth: PERIOD,
      status: 'proposed',
    })

    const response = await putRestDay(world)
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('PeriodProposed')
    expect(response.body.details?.year_month).toBe(PERIOD)
    expect(await kindFor(world.patternId, EDIT_DATE)).toBe('work')
  })

  it('refuses a changed closed-month roster with the existing PeriodClosed response', async () => {
    const world = await seedPatternWorld(8403)
    await seedAccountingPeriodFixture({
      departmentId: world.departmentId,
      yearMonth: PERIOD,
      status: 'closed',
    })

    const response = await putRestDay(world)
    expect(response.status).toBe(409)
    expect(response.body.code).toBe('PeriodClosed')
    expect(response.body.details?.year_month).toBe(PERIOD)
    expect(await kindFor(world.patternId, EDIT_DATE)).toBe('work')
  })

  it('allows an edit confined to a live month when another assigned month is closed', async () => {
    const world = await seedPatternWorld(8404, ['2026-05', '2026-06'])
    await seedAccountingPeriodFixture({
      departmentId: world.departmentId,
      yearMonth: PERIOD,
      status: 'closed',
    })

    const patternId = world.patternIdsByPeriod.get('2026-06')
    if (!patternId) throw new Error('June roster fixture was not created')
    const response = await putRestDay(world, patternId, '2026-06-15')
    expect(response.status, response.text).toBe(200)
    expect(await kindFor(patternId, '2026-06-15')).toBe('rest')
  })
})

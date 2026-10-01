import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  seedContractFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import {
  seedAssignmentFixture,
  seedFlipEventFixture,
  seedPatternFixture,
  seedTransitionDayOverrideFixture,
} from '../../fixtures/p2/index.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

const PERIOD = '2026-05'
const TRANSITION_DATE = '2026-05-20'
const NEXT_DATE = '2026-05-21'
const EIGHT_HOURS = 8 * 60 * 60
const SIX_HOURS = 6 * 60 * 60

type TransitionWorld = {
  contractId: string
  departmentId: string
  contractSiteId: string
  overrideSiteId: string
}

let app: TestApp
let agent: Awaited<ReturnType<TestApp['asStaff']>>['agent']

beforeAll(async () => {
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
})

beforeEach(async () => {
  const session = await app.asStaff()
  agent = session.agent
})

async function seedTransitionWorld(
  n: number,
  options: { contractSite: 's1' | 's2'; overrideSite: 's1' | 's2' },
): Promise<TransitionWorld> {
  const sites = {
    s1: await seedOrgFixture({ n }),
    s2: await seedOrgFixture({ n: n + 1 }),
  }
  const contractOrg = sites[options.contractSite]
  const overrideOrg = sites[options.overrideSite]
  const person = await seedPersonFixture({ n })
  const contract = await seedContractFixture({
    n,
    personId: person.id,
    siteId: contractOrg.siteId,
    departmentId: contractOrg.openDepartmentId,
  })

  const segmentPattern = await seedPatternFixture({
    n: n + 100,
    siteId: contractOrg.siteId,
    departmentId: contractOrg.openDepartmentId,
    code: `SP-SEG-${n}`,
    periodKind: 'date_range',
    periodStart: `${PERIOD}-01`,
    periodEnd: `${PERIOD}-31`,
    days: [{ date: TRANSITION_DATE, day_kind: 'work', seconds: EIGHT_HOURS }],
  })
  await seedAssignmentFixture({
    n,
    employmentContractId: contract.id,
    rosterPatternId: segmentPattern.id,
    validFrom: `${PERIOD}-01`,
    validTo: '2026-06-01',
  })

  const incomingPattern = await seedPatternFixture({
    n: n + 200,
    siteId: overrideOrg.siteId,
    departmentId: overrideOrg.openDepartmentId,
    code: `SP-OVR-${n}`,
    periodKind: 'date_range',
    periodStart: `${PERIOD}-01`,
    periodEnd: `${PERIOD}-31`,
    days: [{ date: TRANSITION_DATE, day_kind: 'work', seconds: EIGHT_HOURS }],
  })
  const flip = await seedFlipEventFixture({
    n,
    scopeKind: 'contract',
    scopeRef: contract.id,
    effectiveFrom: TRANSITION_DATE,
    newPatternId: incomingPattern.id,
  })
  // A legacy transition override can retain a different incoming-site pattern from the
  // current assignment. Migration 0311 deliberately does not rejudge old assignments.
  await seedTransitionDayOverrideFixture({
    n,
    employmentContractId: contract.id,
    date: TRANSITION_DATE,
    seconds: EIGHT_HOURS,
    outgoingPatternId: segmentPattern.id,
    incomingPatternId: incomingPattern.id,
    outgoingSeconds: 4 * 60 * 60,
    incomingSeconds: 4 * 60 * 60,
    flipEventId: flip.id,
  })

  return {
    contractId: contract.id,
    departmentId: contractOrg.openDepartmentId,
    contractSiteId: contractOrg.siteId,
    overrideSiteId: overrideOrg.siteId,
  }
}

async function proposePeriod(world: TransitionWorld): Promise<void> {
  await seedAccountingPeriodFixture({
    departmentId: world.departmentId,
    yearMonth: PERIOD,
    status: 'proposed',
  })
}

function specialPeriodBody(siteId: string) {
  return {
    scope_kind: 'site',
    scope_ref: siteId,
    valid_from: TRANSITION_DATE,
    valid_to: NEXT_DATE,
    roster_pattern_id: null,
    adjust_kind: 'ratio',
    adjust_value: '0.7500',
    name_ar: 'نافذة يوم الانتقال',
  }
}

async function transitionProjection(contractId: string) {
  const { rows } = await ownerPool().query<{
    required_seconds: number
    special_period: { id: string; adjust_value: string } | null
  }>(
    `SELECT required_seconds, special_period
       FROM rostering_day(ARRAY[$1]::text[], $2::date, $2::date, 'payroll')`,
    [contractId, TRANSITION_DATE],
  )
  return rows[0]
}

describe('POST /special-periods · transition-day effective-site frozen-month governance', () => {
  it('refuses a proposed-month window matching the transition override site, even when the contract and current segment are at another site', async () => {
    const world = await seedTransitionWorld(9101, { contractSite: 's1', overrideSite: 's2' })
    await proposePeriod(world)

    const response = await agent.post('/api/special-periods').send(specialPeriodBody(world.overrideSiteId))

    expect(response.status, response.text).toBe(409)
    expect(response.body.code).toBe('PeriodProposed')
    expect(response.body.details?.year_month).toBe(PERIOD)
  })

  it('allows a proposed-month window for the contract site when the transition override moves that day elsewhere', async () => {
    const world = await seedTransitionWorld(9103, { contractSite: 's2', overrideSite: 's1' })
    await proposePeriod(world)

    const response = await agent.post('/api/special-periods').send(specialPeriodBody(world.contractSiteId))

    expect(response.status, response.text).toBe(201)
    const day = await transitionProjection(world.contractId)
    expect(day?.required_seconds).toBe(EIGHT_HOURS)
    expect(day?.special_period).toBeNull()
  })

  it('allows an affected transition-day site in an open month and projects its special-period hours', async () => {
    const world = await seedTransitionWorld(9105, { contractSite: 's1', overrideSite: 's2' })
    await seedAccountingPeriodFixture({
      departmentId: world.departmentId,
      yearMonth: PERIOD,
      status: 'open',
    })

    const response = await agent.post('/api/special-periods').send(specialPeriodBody(world.overrideSiteId))

    expect(response.status, response.text).toBe(201)
    const day = await transitionProjection(world.contractId)
    expect(day?.required_seconds).toBe(SIX_HOURS)
    expect(day?.special_period?.id).toBe(response.body.id)
    expect(day?.special_period?.adjust_value).toBe('0.7500')
  })
})

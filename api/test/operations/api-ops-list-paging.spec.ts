import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'
import { seedContractFixture, seedLookupsFixture, seedOrgFixture } from '../fixtures/p1/index.js'
import {
  seedAssignmentFixture,
  seedCycleFixture,
  seedDeclarationFixture,
  seedFlipEventFixture,
  seedHolidayFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  seedSpecialPeriodFixture,
  seedTransitionDayOverrideFixture,
} from '../fixtures/p2/index.js'
import { seedImportBatchFixture, seedPunchEventsFixture } from '../fixtures/p3/index.js'
import { createTestApp, type TestApp } from '../support/app.js'
import { expectPagedList } from '../support/paging.js'

/**
 * Lane 3's rostering lists do not share one domain gate with a natural paging fixture.
 * This small world creates the subjects (patterns, assignments, declarations, holidays,
 * flips and overrides) and lets the common helper assert the canonical page contract on
 * every remaining list route.  It deliberately does not manufacture response rows.
 */
describe('lane 3 API operations list paging', () => {
  let app!: TestApp
  let agent!: Awaited<ReturnType<TestApp['asStaff']>>['agent']
  let world!: {
    siteId: string
    departmentId: string
    contractId: string
    period: string
  }

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    const org = await seedOrgFixture({ n: 7300 })
    const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
    const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
    await seedCycleFixture({ siteId: org.siteId, shifts })

    const patternA = await seedPatternFixture({
      n: 7301,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      code: 'PAGING-A',
      periodStart: '2026-05-01',
      periodEnd: '2026-05-31',
    })
    const patternB = await seedPatternFixture({
      n: 7302,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      code: 'PAGING-B',
      periodStart: '2026-05-01',
      periodEnd: '2026-05-31',
    })

    const contractA = await seedContractFixture({
      n: 7301,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
    })
    const contractB = await seedContractFixture({
      n: 7302,
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      jobTitleId: lookups.jobTitleIds[0],
      gradeId: lookups.gradeIds[0],
    })
    await seedAssignmentFixture({
      n: 7301,
      employmentContractId: contractA.id,
      rosterPatternId: patternA.id,
      validFrom: '2026-05-01',
    })
    await seedAssignmentFixture({
      n: 7302,
      employmentContractId: contractB.id,
      rosterPatternId: patternB.id,
      validFrom: '2026-05-01',
    })

    await seedDeclarationFixture({
      n: 7300,
      commercialContractId: org.commercialContractId,
      departmentId: org.openDepartmentId,
      period: '2026-05',
      rows: [
        { declaredShiftCode: 'PAGING-DAY', dutyString: '8*1', declaredHeadcount: 2 },
        { declaredShiftCode: 'PAGING-NIGHT', dutyString: '12*1', declaredHeadcount: 1 },
      ],
    })

    await seedHolidayFixture({ n: 7300 })
    await seedSpecialPeriodFixture({ n: 7301, scopeRef: org.siteId })
    await seedSpecialPeriodFixture({
      n: 7302,
      scopeRef: org.siteId,
      validFrom: '2026-04-01',
      validTo: '2026-04-15',
    })

    const flip = await seedFlipEventFixture({
      n: 7301,
      effectiveFrom: '2026-05-14',
      scopeRef: contractA.id,
      newPatternId: patternB.id,
    })
    await seedTransitionDayOverrideFixture({
      n: 7301,
      employmentContractId: contractA.id,
      date: '2026-05-14',
      seconds: 8 * 3600,
      incomingPatternId: patternB.id,
      outgoingPatternId: patternA.id,
      outgoingSeconds: 4 * 3600,
      incomingSeconds: 4 * 3600,
      flipEventId: flip.id,
    })
    const unresolvedBatch = await seedImportBatchFixture({ siteId: org.siteId })
    await seedPunchEventsFixture(unresolvedBatch.id, [
      {
        deviceSerial: 'LANE3-PAGING-DEVICE',
        rawBadge: 'LANE3-PAGING-BADGE',
        punchedAt: '2026-05-14T06:00:00+03:00',
        punchState: 'check_in',
        entryDateProvisional: '2026-05-14',
        resolutionStatus: 'quarantined',
      },
    ], { deviceSiteId: org.siteId })

    world = {
      siteId: org.siteId,
      departmentId: org.openDepartmentId,
      contractId: contractA.id,
      period: '2026-05',
    }
    agent = (await app.asStaff()).agent
  })

  it('pages the remaining rostering list endpoints and keeps their full-set totals stable', async () => {
    await expectPagedList(agent, '/api/punches/unresolved', {
      query: { period: world.period, status: 'quarantined' },
      limit: 1,
      orderKey: 'id',
      totalsKeys: [
        'quarantined',
        'foreign_candidate',
        'distinct_badges',
        'distinct_devices',
        'earliest_punched_at',
        'latest_punched_at',
      ],
    })
    await expectPagedList(agent, '/api/assignments', {
      query: { department: world.departmentId },
      limit: 1,
      orderKey: 'id',
      totalsKeys: ['distinct_person_count'],
    })
    await expectPagedList(agent, '/api/cycles', {
      query: { site: world.siteId },
      limit: 2,
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/client-roster-declarations', {
      query: { department: world.departmentId, period: world.period },
      limit: 1,
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/flips', {
      query: { scope_ref: world.contractId },
      limit: 1,
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/holiday-calendars', {
      query: { year: '2026' },
      limit: 1,
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/holidays', {
      query: { year: '2026' },
      limit: 2,
      orderKey: 'id',
      totalsKeys: ['active_count', 'warning_pair_count', 'affected_pattern_count'],
    })
    await expectPagedList(agent, '/api/patterns', {
      query: { site: world.siteId, period: world.period },
      limit: 1,
      orderKey: 'id',
      totalsKeys: ['generated_count', 'personal_count', 'period_seconds_total'],
    })
    await expectPagedList(agent, '/api/shift-types', {
      query: { site: world.siteId },
      limit: 2,
      orderKey: 'id',
      totalsKeys: [],
    })
    await expectPagedList(agent, '/api/special-periods', {
      query: { scope_ref: world.siteId },
      limit: 1,
      orderKey: 'id',
      totalsKeys: ['unconfirmed_count', 'override_count'],
    })
    await expectPagedList(agent, '/api/transition-days', {
      query: { contract: world.contractId, period: world.period },
      limit: 1,
      orderKey: 'id',
      totalsKeys: ['affected_people_count', 'flip_count'],
    })
    await expectPagedList(agent, '/api/roster-variance', {
      query: { department: world.departmentId, period: world.period },
      limit: 1,
      orderKey: 'department_id',
      totalsKeys: [
        'declared_heads',
        'employed_heads',
        'declared_seconds',
        'roster_seconds',
        'head_gap',
        'seconds_gap',
      ],
    })
  })
})

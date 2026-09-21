import type { BreakdownEntry, RequiredHoursResponse } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  isOutOfRoster,
  rosterDay,
  rosterDays,
  suggestedSeconds,
  suggestedSecondsFor,
} from '../../../src/operations/rostering/index.js'
import {
  JULY,
  applyPublicHolidays,
  dateOf,
  seedAssignmentFixture,
  seedContractFixture,
  seedFlipEventFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  seedTransitionDayOverrideFixture,
  weekdayMonth,
} from '../../fixtures/p2/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * P3-T00b / PD-118 — the roster at day grain, and the reason it is not a second
 * implementation of anything.
 *
 * Phase 3 needs the day four times: suggested fill (§2.10), `out_of_roster` (§1.2),
 * roster-aware pairing (§2.6) and T-13/T-14 (§2.17). Phase 2 exposes the roster at MONTH
 * grain and nothing finer, and its handoff named what happens next: «a fourth
 * implementation of the override-first precedence». Carried-forward item 22 is the record
 * of the third — `special-period.ts` and 0204's SQL agree branch for branch today and
 * nothing in this repository would notice them parting.
 *
 * **So the last case in this file is the load-bearing one.** `rostering_day()` is
 * `rostering_projection_walk()` with its own `breakdown` array expanded, and the conformance
 * case asserts exactly that: every field of every day, against the breakdown the
 * `/required-hours` read returns, cell for cell. If somebody ever «optimises» this function
 * into a hand-written join, that case goes red on the first day the two disagree — which is
 * the check item 22 says is missing everywhere else.
 */
describe('P3-T00b · the roster at day grain', () => {
  const FRIDAY = 5
  const HOUR = 3_600

  /** July 2026: the 3rd is a Friday, and `weekdayMonth` rests Fridays. */
  const A_WORK_DAY = dateOf(JULY, 2)
  const A_REST_DAY = dateOf(JULY, 3)
  /** A Wednesday, so it is a `work` day the calendar turned rather than a rest day. */
  const A_PUBLIC_HOLIDAY = dateOf(JULY, 8)

  let app: TestApp
  let agent: Agent
  let contractId: string
  let siteId: string
  let departmentId: string | null
  let patternNameAr: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    const contract = await seedContractFixture()
    const shifts = await seedShiftTypesFixture()
    // The public holiday is part of the FIXTURE, not seeded later. `seedHolidayFixture`
    // writes `holiday` rows and does not convert `pattern_day` — the conversion is
    // `HolidayService`'s (PD-66, P2-T04b), and a fixture that wrote a holiday row and
    // expected a converted day would be asserting a mechanism it did not run.
    const pattern = await seedPatternFixture({
      siteId: contract.siteId,
      departmentId: contract.departmentId,
      code: 'KK',
      nameAr: 'نمط أيام يوليو',
      days: applyPublicHolidays(
        weekdayMonth(JULY, { hours: 8, restWeekdays: [FRIDAY], shiftTypeId: shifts.dailyId }),
        [A_PUBLIC_HOLIDAY],
      ),
    })
    await seedAssignmentFixture({
      employmentContractId: contract.id,
      rosterPatternId: pattern.id,
    })
    contractId = contract.id
    siteId = contract.siteId
    departmentId = contract.departmentId
    patternNameAr = 'نمط أيام يوليو'
    // Per TEST, never in `beforeAll`: `test/setup.ts` truncates in a `beforeEach` and takes
    // the `user_account` row `asStaff()` seeds with it.
    agent = (await app.asStaff()).agent
  })



  it('returns one row per employed date, and none for a date the contract has no roster on', async () => {
    const days = await rosterDays([contractId], dateOf(JULY, 1), dateOf(JULY, 31))
    expect(days).toHaveLength(31)
    expect(days.every((day) => day.employment_contract_id === contractId)).toBe(true)
    expect(days.map((day) => day.date)).toEqual(
      Array.from({ length: 31 }, (_, i) => dateOf(JULY, i + 1)),
    )
  })

  it('a work day carries its seconds; a rest day carries zero and says which it is', async () => {
    const work = await rosterDay(contractId, A_WORK_DAY)
    expect(work).toMatchObject({ source: 'segment', day_kind: 'work', roster_seconds: 8 * HOUR, pattern_name_ar: patternNameAr })
    const rest = await rosterDay(contractId, A_REST_DAY)
    expect(rest).toMatchObject({ source: 'segment', day_kind: 'rest', roster_seconds: 0, pattern_name_ar: patternNameAr })
  })

  it('a date the segment covers but the pattern does not carries a NULL day_kind, not a zero', async () => {
    // The assignment fixture is OPEN-ENDED — «يضل ماشي عليه لحد ما أجي أغيّره» — so a date a
    // year past the pattern's own days is still inside the segment. The walk answers
    // `source = 'segment'` with a NULL `day_kind`, which is the true statement: this man IS
    // assigned here, and the pattern says nothing about the day. That is a third answer,
    // distinct from a rest day (`day_kind = 'rest'`) and from an unassigned date, and all
    // three are out of roster for different reasons.
    const beyond = await rosterDay(contractId, '2027-06-15')
    expect(beyond?.source).toBe('segment')
    expect(beyond?.day_kind).toBeNull()
    expect(beyond?.roster_seconds).toBe(0)
    expect(await isOutOfRoster(contractId, '2027-06-15')).toBe(true)
  })

  it('a date outside the contract’s employment yields NO ROW at all', async () => {
    // Not a zero and not a NULL day: no row. The walk's `dates` CTE is bounded by
    // `effective_from`/`effective_to`, and «this man was not employed» is an answer the
    // absence of a row makes unmistakable — INV-7's own reading, one table over.
    const before = await rosterDay(contractId, '2019-01-01')
    expect(before).toBeNull()
    expect(await isOutOfRoster(contractId, '2019-01-01')).toBe(true)
  })

  describe('out_of_roster', () => {
    it('is false on a work day and true on a rest day', async () => {
      expect(await isOutOfRoster(contractId, A_WORK_DAY)).toBe(false)
      expect(await isOutOfRoster(contractId, A_REST_DAY)).toBe(true)
    })

    it('is true on a public holiday, which is a work day the calendar turned', async () => {
      // FR-ATT-6 counts a PH as out of roster: attendance on it is captured, visible, and
      // payable only once a supervisor accepts it. PD-66 moves `day_kind` and leaves the
      // seconds alone, so this is a day with hours on it that is still out of roster.
      const day = await rosterDay(contractId, A_PUBLIC_HOLIDAY)
      expect(day?.day_kind).toBe('public_holiday')
      expect(day?.roster_seconds, 'the pattern still demanded the day — BR-6a').toBe(8 * HOUR)
      expect(day?.required_seconds, 'a public holiday leaves المطلوب — INV-22').toBe(0)
      expect(await isOutOfRoster(contractId, A_PUBLIC_HOLIDAY)).toBe(true)
    })

    it('is true for a date outside the contract’s employment at all', async () => {
      expect(await isOutOfRoster(contractId, '2027-06-15')).toBe(true)
    })
  })

  describe('suggested fill', () => {
    it('suggests the shift’s own hours, and NOTHING on a rest day', async () => {
      expect(await suggestedSeconds(contractId, A_WORK_DAY)).toBe(8 * HOUR)
      expect(
        await suggestedSeconds(contractId, A_REST_DAY),
        'a rest day must suggest NULL, not 0 — «no suggestion» and «suggested zero» are ' +
          'different answers and Ctrl+D fills only the first as nothing',
      ).toBeNull()
    })

    it('suggests nothing on a public holiday', async () => {
      expect(await suggestedSeconds(contractId, A_PUBLIC_HOLIDAY)).toBeNull()
    })

    it('answers for a whole cohort in one call, omitting the contracts with no work day', async () => {
      const onWork = await suggestedSecondsFor([contractId], A_WORK_DAY)
      expect(onWork.get(contractId)).toBe(8 * HOUR)
      const onRest = await suggestedSecondsFor([contractId], A_REST_DAY)
      expect(onRest.has(contractId), 'a rest day must be ABSENT from the map, not zero in it').toBe(
        false,
      )
    })
  })

  it('reads the transition-day override FIRST, exactly as the walk does', async () => {
    // The precedence the whole design turns on: `transition_day_override` wins over the
    // covering segment's `pattern_day`. Asserted on a REST day whose override says 12 h, so
    // that a function reading the segment first would answer 0 and be caught.
    const shifts = await seedShiftTypesFixture()
    const incoming = await seedPatternFixture({
      siteId,
      departmentId,
      code: 'MM',
      days: weekdayMonth(JULY, { hours: 12, restWeekdays: [], shiftTypeId: shifts.dailyId }),
    })
    const flip = await seedFlipEventFixture({
      effectiveFrom: A_REST_DAY,
      scopeKind: 'contract',
      scopeRef: contractId,
      newPatternId: incoming.id,
      affectedContractIds: [contractId],
    })
    await seedTransitionDayOverrideFixture({
      employmentContractId: contractId,
      date: A_REST_DAY,
      seconds: 12 * HOUR,
      outgoingSeconds: 6 * HOUR,
      incomingSeconds: 6 * HOUR,
      dayKind: 'work',
      incomingPatternId: incoming.id,
      flipEventId: flip.id,
    })

    const day = await rosterDay(contractId, A_REST_DAY)
    expect(day?.source).toBe('override')
    expect(day?.day_kind).toBe('work')
    expect(day?.roster_seconds).toBe(12 * HOUR)
    expect(day?.boundary_split, '6 outgoing + 6 incoming is two crews on one day — PD-99').toBe(
      true,
    )
    expect(await isOutOfRoster(contractId, A_REST_DAY)).toBe(false)
  })

  it('agrees with /required-hours’ own breakdown, day for day and field for field', async () => {
    // THE CONFORMANCE CASE. `rostering_day()` is the walk with its breakdown expanded, and
    // this is what says so. It is the check carried-forward item 22 reports as missing
    // between `special-period.ts` and 0204's SQL — written here, for the one place phase 3
    // could have grown a fourth copy of the precedence.
    const response = await agent
      .get('/api/required-hours')
      .query({ contract: contractId, period: JULY })
    expect(response.status, response.text).toBe(200)
    const body = response.body as { rows: RequiredHoursResponse[] }
    const breakdown: readonly BreakdownEntry[] = body.rows[0]?.breakdown ?? []
    expect(breakdown.length, 'the projection returned no breakdown to compare against').toBeGreaterThan(0)

    const days = await rosterDays([contractId], dateOf(JULY, 1), dateOf(JULY, 31))
    const byDate = new Map(days.map((day) => [day.date, day]))
    expect(days).toHaveLength(breakdown.length)

    for (const entry of breakdown) {
      const day = byDate.get(entry.date)
      expect(day, `no day-grain row for ${entry.date}`).toBeDefined()
      expect({
        source: day?.source,
        day_kind: day?.day_kind,
        pattern_code: day?.pattern_code,
        pattern_name_ar: day?.pattern_name_ar,
        required_seconds: day?.required_seconds,
        roster_seconds: day?.roster_seconds,
        boundary_split: day?.boundary_split,
      }).toEqual({
        source: entry.source,
        day_kind: entry.day_kind,
        pattern_code: entry.pattern_code,
        pattern_name_ar: entry.pattern_name_ar,
        required_seconds: entry.required_seconds,
        roster_seconds: entry.roster_seconds,
        boundary_split: entry.boundary_split,
      })
    }
  })
})

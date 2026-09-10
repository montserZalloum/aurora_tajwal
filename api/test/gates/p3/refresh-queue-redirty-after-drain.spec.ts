import type { CreateHolidayInput } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { drainAttendanceOutOfRoster } from '../../../src/operations/attendance/index.js'
import {
  REFRESH_CONSUMERS,
  outstandingRefreshPairs,
  registerRefreshDrainHook,
  unregisterRefreshDrainHook,
} from '../../../src/operations/rostering/index.js'
import { drainRefreshQueue, markRefreshConsumed } from '../../../src/operations/rostering/projections/drain.js'
import { inTransaction, withTransaction } from '../../../src/platform/db/tx.js'
import { seedContractFixture, seedOrgFixture } from '../../fixtures/p1/index.js'
import {
  JULY,
  dateOf,
  requiredSecondsOf,
  seedAssignmentFixture,
  seedHolidayFixture,
  seedPatternDays,
  seedPatternFixture,
  seedShiftTypesFixture,
  weekdayMonth,
  type DaySpec,
} from '../../fixtures/p2/index.js'
import { seedAttendanceRecordFixture } from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * P3-FIX-09 / PD-281 — a pair that was drained once is never outstanding again, for any
 * consumer, no matter how many times the roster is changed afterwards. The orchestrator's
 * falsifier, red today for the right reason (PD-179's shape).
 *
 * ## The mechanism, from the three files that make it
 *
 *   · `0201:190-304` — the five enqueue triggers (assignment insert/update, the `_old`
 *     variant, `transition_day_override` insert, `pattern_day` insert/update,
 *     `special_period_adjustment` insert/update) all insert into
 *     `rostering_projection_refresh_queue` with **`ON CONFLICT (employment_contract_id,
 *     period) DO NOTHING`**. A second write to a pair that already has a row leaves no
 *     trace: no new row, no new `enqueued_at`, no new `reason`. `projections/drain.ts:
 *     110-140` records that fact in its own words and draws the right conclusion for
 *     READING («never scoped to mine») — but not for CONSUMING.
 *   · `0205` marked a consumed row with `consumed_at`; `0298:51-60` replaced that with
 *     `rostering_refresh_consumption (contract, period, consumer)` and `markRefreshConsumed`
 *     writes it `ON CONFLICT DO NOTHING` (`drain.ts:55-70`). Outstanding-for-a-consumer is
 *     the anti-join `queue EXCEPT consumption` (`drain.ts:35-52`). Neither migration touched
 *     the enqueue side (0298's own header: «the enqueue side is untouched»).
 *   · So: enqueue → drain (consumption row written) → a LATER dirtying write on the same
 *     (contract, period) → the trigger's `DO NOTHING` fires, the consumption row stands, the
 *     anti-join is empty. The pair is never outstanding again, for ANY consumer, for the rest
 *     of its life. `drain.ts:136-139` says exactly this and calls it the design: «a row is
 *     read and marked at most once across its whole life». That sentence is true, and it is
 *     the defect.
 *
 * ## Why nothing landed has ever seen it
 *
 * In production every write path drains inside its own transaction before returning
 * (`assignment.service.ts:281, :292`; `holiday.service.ts:173, :220, :274`;
 * `special-period.service.ts:96, :142`; `yearly-plan.ts:396`). The p2 gates seed their
 * assignment through a FIXTURE — no drain — so the pair is still outstanding when the
 * endpoint under test fires its own drain (`holiday-change-regenerates-day-kind.spec.ts`'s
 * `refreshed the projection itself` case is exactly that shape). `refresh-queue-consumers.
 * spec.ts` drains and marks but never re-dirties afterwards. `out-of-roster.spec.ts:344-414`
 * (clause 2) flips the day BEFORE it ever drains. No landed case has the sequence
 * «drain, then change the same month again» — which is every real month after its first
 * edit.
 *
 * ## The three cases
 *
 *   1. QUEUE LEVEL, both consumers. Assignment trigger enqueues July; both drains consume;
 *      `pattern_day_enqueue_update` (0201:280-283) fires on a second change; the pair must be
 *      outstanding again for BOTH consumers. Red today: empty for both.
 *   2. END TO END through the real drains. `PUT /api/assignments` drains the projection on
 *      its own transaction (`assignment.service.ts:281`); `POST /api/holidays` then converts
 *      2026-07-15 and drains again (`holiday.service.ts:173`). المطلوب for July must drop by
 *      that day's 28,800 s — `holiday-change-regenerates-day-kind.spec.ts`'s own number. Red
 *      today: the projection still reads the pre-holiday 748,800. The mirror control seeds
 *      the assignment through the fixture (no prior drain) and is green today, pinning that
 *      the first-write path keeps working after the fix.
 *   3. THE ATTENDANCE HALF. `drainAttendanceOutOfRoster` has NO production caller
 *      (`grep drainAttendanceOutOfRoster api/src` → the barrel's doc block only; PD-273
 *      records it as stated debt). Until something calls it on the write path, the
 *      end-to-end `out_of_roster` assertion cannot be made against production code — an
 *      `it.todo` naming that debt, so the gap is a row and not a silence.
 *
 * ## ORCHESTRATION §2.5 A, one line each
 *
 *   · Red for the right reason: case 1 fails on an EMPTY anti-join, case 2 on the
 *     pre-holiday 748,800 — never a 404, never a fixture error.
 *   · Reaches the writer: the queue row and the consumption row are written by 0201's
 *     triggers and by `markRefreshConsumed`; the projection by `refreshProjection`; nothing
 *     here writes the outcome by hand (`seedPatternDays` writes the SUBJECT, the roster).
 *   · Golden not from the SUT: 748,800 / 720,000 / 28,800 are `requiredSecondsOf(julyDays)`
 *     over the fixture's own `DaySpec[]` and the holiday gate's constants, never the
 *     projection's answer.
 *   · Negative control reachable: the control case drives the identical holiday write with
 *     the identical assertion and passes — the only difference is whether a drain ran first.
 *   · Pins sourced: PD-96, PD-117, PD-273, PD-281; 0201:190-304; 0205; 0298:51-60;
 *     drain.ts:35-70, :110-140; PD-66 for the choice of a work day (a rest Friday would be
 *     converted by nothing).
 *   · Tenancy probe: no route is registered here; the two routes used already take theirs in
 *     the p2 gates (`asStaff()` on the default entity).
 */

const FRIDAY = 5
const JULY_START = '2026-07-01'
const AUGUST_START = '2026-08-01'
/** A Wednesday the pattern WORKS — a holiday converts a work day only (PD-66). */
const THE_HOLIDAY = '2026-07-15'
const DAY_SECONDS = 28_800
const HOLIDAY_NAME_AR = 'عطلة رسمية — تجربة إعادة التلويث'

type ProjectionRow = { required_seconds: number }

async function requiredSecondsProjected(contractId: string): Promise<number | undefined> {
  const { rows } = await ownerPool().query<ProjectionRow>(
    `SELECT required_seconds
       FROM rostering_projection
      WHERE employment_contract_id = $1 AND period = $2 AND face = 'payroll'`,
    [contractId, JULY],
  )
  return rows[0]?.required_seconds
}

async function outstandingFor(consumer: string, contractId: string): Promise<boolean> {
  const pairs = await inTransaction((tx) => outstandingRefreshPairs(tx, consumer as never))
  return pairs.some((pair) => pair.employment_contract_id === contractId && pair.period === JULY)
}

function holidayBody(calendarId: string, date: string): CreateHolidayInput {
  return {
    calendar_id: calendarId,
    date,
    name_ar: HOLIDAY_NAME_AR,
    block_id: null,
    length_days: 1,
    day_index: 1,
    unconfirmed: false,
  }
}

type World = {
  contractId: string
  departmentId: string
  patternId: string
  calendarId: string
  julyDays: DaySpec[]
}

/** One org, one eight-hour Friday-resting July pattern, one contract, an empty calendar. */
async function buildWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
  const calendar = await seedHolidayFixture({ dates: [], unconfirmed: false })
  const julyDays = weekdayMonth(JULY, { hours: 8, restWeekdays: [FRIDAY], shiftTypeId: shifts.officeId })
  const pattern = await seedPatternFixture({
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    code: 'RD-2026-07',
    nameAr: 'شهري ٨ ساعات — إعادة التلويث',
    days: julyDays,
  })
  const contract = await seedContractFixture({ siteId: org.siteId, departmentId: org.openDepartmentId })
  return {
    contractId: contract.id,
    departmentId: org.openDepartmentId,
    patternId: pattern.id,
    calendarId: calendar.calendarId,
    julyDays,
  }
}

describe('P3-FIX-09 / PD-281 · a drained pair must become outstanding again when the roster changes again', () => {
  describe('the fixture premises', () => {
    it('July is 26 work days at 28,800 s, so المطلوب is 748,800 before a holiday and 720,000 after', () => {
      const days = weekdayMonth(JULY, { hours: 8, restWeekdays: [FRIDAY] })
      expect(requiredSecondsOf(days)).toBe(748_800)
      expect(days.find((day) => day.date === THE_HOLIDAY)?.day_kind, 'the holiday must land on a WORK day (PD-66)').toBe('work')
      expect(requiredSecondsOf(days) - DAY_SECONDS).toBe(720_000)
    })
  })

  describe('1 · queue level — both consumers', () => {
    it('after both consumers drained July, a second pattern_day change makes July outstanding AGAIN for both', async () => {
      const world = await buildWorld()
      await seedAssignmentFixture({
        employmentContractId: world.contractId,
        departmentId: world.departmentId,
        rosterPatternId: world.patternId,
        validFrom: JULY_START,
        validTo: AUGUST_START,
      })

      // Premise: the assignment trigger (0201:208-216) dirtied July for both readers.
      expect(await outstandingFor(REFRESH_CONSUMERS.rosteringProjection, world.contractId)).toBe(true)
      expect(await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster, world.contractId)).toBe(true)

      // Both consumers finish with it — the state every real month is in after its first edit.
      await withTransaction((tx) => drainRefreshQueue(tx))
      await withTransaction((tx) => drainAttendanceOutOfRoster(tx))
      expect(await outstandingFor(REFRESH_CONSUMERS.rosteringProjection, world.contractId)).toBe(false)
      expect(await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster, world.contractId)).toBe(false)

      // The SECOND change to the same month: one work day becomes rest. `pattern_day_enqueue_update`
      // (0201:280-283) fires and hits `ON CONFLICT (employment_contract_id, period) DO NOTHING`.
      await seedPatternDays(world.patternId, [
        { date: dateOf(JULY, 10), day_kind: 'rest', seconds: 0, shift_type_id: null },
      ])

      // WHERE THE RED COMES FROM. The queue row for (contract, July) already exists and the
      // consumption rows stand, so the anti-join is empty for both consumers — the roster
      // changed and nobody will ever be told.
      expect(
        await outstandingFor(REFRESH_CONSUMERS.rosteringProjection, world.contractId),
        'the projection consumer must see the month dirtied again after its own drain (PD-281)',
      ).toBe(true)
      expect(
        await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster, world.contractId),
        'the attendance consumer must see the month dirtied again after its own drain (PD-281)',
      ).toBe(true)
    })
  })

  describe('1b · the mark records the generation it READ, and never lowers one (PD-281; drain.ts markRefreshConsumed)', () => {
    it('a mark at an OLDER generation than the one already recorded is a no-op — GREATEST, never a plain overwrite', async () => {
      const world = await buildWorld()
      await seedAssignmentFixture({
        employmentContractId: world.contractId,
        departmentId: world.departmentId,
        rosterPatternId: world.patternId,
        validFrom: JULY_START,
        validTo: AUGUST_START,
      })
      // Dirty it a second time so the queue row sits at generation 2, then consume at 2.
      await seedPatternDays(world.patternId, [{ date: dateOf(JULY, 10), day_kind: 'rest', seconds: 0, shift_type_id: null }])
      const read = await withTransaction((tx) => outstandingRefreshPairs(tx, REFRESH_CONSUMERS.rosteringProjection))
      const pair = read.find((row) => row.employment_contract_id === world.contractId)
      expect(pair, 'premise: the pair is outstanding').toBeDefined()
      if (!pair) return
      expect(pair.generation, 'premise: two dirtying writes → generation 2').toBe(2)
      await withTransaction((tx) => markRefreshConsumed(tx, REFRESH_CONSUMERS.rosteringProjection, [pair]))
      expect(await outstandingFor(REFRESH_CONSUMERS.rosteringProjection, world.contractId)).toBe(false)

      // A stale mark — the same pair at generation 1 — must not reopen the pair: a plain
      // `SET consumed_generation = EXCLUDED` would write 1 under a generation-2 row and make
      // the month outstanding again for nothing (the kill for `GREATEST`).
      await withTransaction((tx) =>
        markRefreshConsumed(tx, REFRESH_CONSUMERS.rosteringProjection, [{ ...pair, generation: 1 }]),
      )
      expect(
        await outstandingFor(REFRESH_CONSUMERS.rosteringProjection, world.contractId),
        'a lower generation never overwrites a higher one',
      ).toBe(false)
    })

    it('a write that lands BETWEEN the read and the mark is not lost: the mark records the generation read, not the current one', async () => {
      const world = await buildWorld()
      await seedAssignmentFixture({
        employmentContractId: world.contractId,
        departmentId: world.departmentId,
        rosterPatternId: world.patternId,
        validFrom: JULY_START,
        validTo: AUGUST_START,
      })
      expect(await outstandingFor(REFRESH_CONSUMERS.rosteringProjection, world.contractId)).toBe(true)

      // One transaction reads the outstanding pairs (generation 1), then — on a SECOND
      // connection that commits on its own (`seedPatternDays` writes through `ownerPool()`) —
      // the month is dirtied again (generation 2), and only then does the first transaction
      // mark what it read. A mark that recorded the CURRENT generation (a subquery on the
      // queue row) would write 2 and hide the second write; recording the generation READ
      // writes 1, and `2 > 1` keeps the month outstanding (drain.ts's own «marks exactly the
      // rows this drain just read» claim, pinned).
      await withTransaction(async (tx) => {
        const read = await outstandingRefreshPairs(tx, REFRESH_CONSUMERS.rosteringProjection)
        const mine = read.filter((row) => row.employment_contract_id === world.contractId)
        expect(mine, 'premise: exactly the one July pair').toHaveLength(1)
        expect(mine[0]?.generation).toBe(1)
        await seedPatternDays(world.patternId, [{ date: dateOf(JULY, 10), day_kind: 'rest', seconds: 0, shift_type_id: null }])
        await markRefreshConsumed(tx, REFRESH_CONSUMERS.rosteringProjection, mine)
      })
      expect(
        await outstandingFor(REFRESH_CONSUMERS.rosteringProjection, world.contractId),
        'the write between read and mark must leave the month outstanding (PD-281)',
      ).toBe(true)

      // The same race on the UPDATE path: a consumption row now exists (generation 1), the
      // pair is outstanding at 2; read it, let a THIRD write land (generation 3), then mark
      // what was read (2). A mark that recorded the current generation would write 3 here
      // through the `DO UPDATE` branch and hide the third write — the first half of this
      // case only reaches the plain INSERT branch (the kill pass found the difference).
      await withTransaction(async (tx) => {
        const read = await outstandingRefreshPairs(tx, REFRESH_CONSUMERS.rosteringProjection)
        const mine = read.filter((row) => row.employment_contract_id === world.contractId)
        expect(mine, 'premise: still the one July pair').toHaveLength(1)
        expect(mine[0]?.generation, 'premise: the second write left it at generation 2').toBe(2)
        await seedPatternDays(world.patternId, [{ date: dateOf(JULY, 11), day_kind: 'rest', seconds: 0, shift_type_id: null }])
        await markRefreshConsumed(tx, REFRESH_CONSUMERS.rosteringProjection, mine)
      })
      expect(
        await outstandingFor(REFRESH_CONSUMERS.rosteringProjection, world.contractId),
        'the third write, between the second read and its mark, must leave the month outstanding too (the DO UPDATE branch)',
      ).toBe(true)
    })
  })

  describe('2 · end to end through the production drains', () => {
    let app: TestApp
    let agent: Agent

    beforeAll(async () => {
      app = await createTestApp()
    })
    afterAll(async () => {
      await app.close()
    })
    beforeEach(async () => {
      agent = (await app.asStaff()).agent
    })

    it('PUT /api/assignments drained July; POST /api/holidays on the 15th must then drop المطلوب by 28,800 s', async () => {
      const world = await buildWorld()

      // The FIRST edit, through the real route: `assignment.service.ts:281` drains the
      // projection on its own transaction and marks July consumed for the projection reader.
      const put = await agent.put('/api/assignments').send({
        employment_contract_id: world.contractId,
        department_id: world.departmentId,
        roster_pattern_id: world.patternId,
        valid_from: JULY_START,
        valid_to: AUGUST_START,
        reason: 'تعيين تموز — تجربة إعادة التلويث',
      })
      expect(put.status, put.text).toBeLessThan(300)
      expect(
        await requiredSecondsProjected(world.contractId),
        'premise — the assignment route drained the projection itself (assignment.service.ts:281)',
      ).toBe(requiredSecondsOf(world.julyDays))
      expect(
        await outstandingFor(REFRESH_CONSUMERS.rosteringProjection, world.contractId),
        'premise — July is consumed for the projection after the route’s own drain',
      ).toBe(false)

      // The SECOND edit to the same month, through the real route: the holiday converts
      // 2026-07-15's `pattern_day` (`pattern_day_enqueue_update`, 0201:280-283) and
      // `holiday.service.ts:173` drains again.
      const holiday = await agent.post('/api/holidays').send(holidayBody(world.calendarId, THE_HOLIDAY))
      expect(holiday.status, holiday.text).toBe(201)

      // WHERE THE RED COMES FROM: the enqueue was `DO NOTHING`, the consumption row stands,
      // the second drain found nothing, and المطلوب still says 748,800.
      expect(
        await requiredSecondsProjected(world.contractId),
        'the second roster change in the month must be projected (PD-281)',
      ).toBe(requiredSecondsOf(world.julyDays) - DAY_SECONDS)
    })

    it('CONTROL — the same holiday write with NO prior drain is projected today', async () => {
      const world = await buildWorld()
      // The fixture writes the assignment and does not drain — July stays outstanding, so
      // the holiday route's own drain has something to do. This is the p2 gate's shape.
      await seedAssignmentFixture({
        employmentContractId: world.contractId,
        departmentId: world.departmentId,
        rosterPatternId: world.patternId,
        validFrom: JULY_START,
        validTo: AUGUST_START,
      })
      expect(await outstandingFor(REFRESH_CONSUMERS.rosteringProjection, world.contractId)).toBe(true)

      const holiday = await agent.post('/api/holidays').send(holidayBody(world.calendarId, THE_HOLIDAY))
      expect(holiday.status, holiday.text).toBe(201)

      expect(
        await requiredSecondsProjected(world.contractId),
        'first-write path — the fix for PD-281 must not break the case that works today',
      ).toBe(requiredSecondsOf(world.julyDays) - DAY_SECONDS)
    })
  })

  describe('3 · the attendance half — P3-T24d, PD-335/PD-336 (a)', () => {
    /**
     * PD-335: `drainRefreshQueue` (`projections/drain.ts`) now runs every REGISTERED consumer
     * hook on its own `tx` after the projection refresh, and the attendance module owes the
     * registration — `AttendanceGridModule` registering `drainAttendanceOutOfRoster` under
     * `REFRESH_CONSUMERS.attendanceOutOfRoster` at boot. Today NOTHING is registered, so the
     * holiday route's own drain (`holiday.service.ts:173`) refreshes the projection and leaves
     * `attendance_record.out_of_roster` exactly where 0301's INSERT trigger left it. That stale
     * `false` is where the red comes from; the pre-fix truth is pinned by the premise case
     * below through a FIXTURE write that drains nothing, and stays true after the fix.
     *
     * Reads: `out_of_roster` straight off the row (0301's `attendance_set_out_of_roster()` is
     * the only writer of the column, PD-109); «outstanding for the attendance consumer» through
     * rostering's own `outstandingRefreshPairs` (drain.ts:35-52, PD-281's generation compare).
     */
    let app: TestApp
    let agent: Agent

    beforeAll(async () => {
      app = await createTestApp()
    })
    afterAll(async () => {
      await app.close()
    })
    beforeEach(async () => {
      agent = (await app.asStaff()).agent
    })

    async function readOutOfRoster(recordId: string): Promise<boolean | undefined> {
      const { rows } = await ownerPool().query<{ out_of_roster: boolean }>(
        'SELECT out_of_roster FROM attendance_record WHERE id = $1',
        [recordId],
      )
      return rows[0]?.out_of_roster
    }

    it('PUT /api/assignments, a record captured on the 15th, then POST /api/holidays on the 15th: out_of_roster is TRUE with nobody calling the drain by hand, and the attendance consumer is caught up (PD-335; PD-281 inherited)', async () => {
      const world = await buildWorld()

      const put = await agent.put('/api/assignments').send({
        employment_contract_id: world.contractId,
        department_id: world.departmentId,
        roster_pattern_id: world.patternId,
        valid_from: JULY_START,
        valid_to: AUGUST_START,
        reason: 'تعيين تموز — نصف الحضور',
      })
      expect(put.status, put.text).toBeLessThan(300)

      // PREMISE (0301's INSERT trigger, PD-109): the 15th is a work day of the assigned
      // pattern, so the record lands `out_of_roster = false` — computed at INSERT, no drain.
      const record = await seedAttendanceRecordFixture({
        employmentContractId: world.contractId,
        departmentId: world.departmentId,
        entryDate: THE_HOLIDAY,
        deviceSeconds: DAY_SECONDS,
        payableSeconds: DAY_SECONDS,
      })
      expect(record.outOfRoster, 'premise — a work day at INSERT time').toBe(false)
      expect(await readOutOfRoster(record.id)).toBe(false)

      // The roster change, through the real route: `holiday.service.ts:173` converts the 15th
      // (`pattern_day_enqueue_update`, 0201:280-283, dirties July again) and drains — and the
      // drain runs the registered attendance hook on the SAME transaction (PD-335).
      const holiday = await agent.post('/api/holidays').send(holidayBody(world.calendarId, THE_HOLIDAY))
      expect(holiday.status, holiday.text).toBe(201)

      // WHERE THE RED COMES FROM: no hook is registered today, so the flag still reads the
      // INSERT-time `false` — the stale cache PD-150 described and PD-273 recorded as debt.
      expect(
        await readOutOfRoster(record.id),
        'the holiday made the 15th a non-work day; the cached flag must follow WITHOUT a manual drain (PD-335)',
      ).toBe(true)
      expect(
        await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster, world.contractId),
        'the attendance consumer is caught up to the holiday’s generation by the route’s own drain (PD-281 inherited)',
      ).toBe(false)
      // And the projection reader agrees about the same write — the two consumers drained on one `tx`.
      expect(await outstandingFor(REFRESH_CONSUMERS.rosteringProjection, world.contractId)).toBe(false)
      expect(await requiredSecondsProjected(world.contractId)).toBe(requiredSecondsOf(world.julyDays) - DAY_SECONDS)
    })

    it('PREMISE (green today and after): a roster change written by a FIXTURE drains nothing, so the flag stays stale and the pair outstanding until the drain runs by hand', async () => {
      const world = await buildWorld()
      await seedAssignmentFixture({
        employmentContractId: world.contractId,
        departmentId: world.departmentId,
        rosterPatternId: world.patternId,
        validFrom: JULY_START,
        validTo: AUGUST_START,
      })
      const record = await seedAttendanceRecordFixture({
        employmentContractId: world.contractId,
        departmentId: world.departmentId,
        entryDate: THE_HOLIDAY,
        deviceSeconds: DAY_SECONDS,
        payableSeconds: DAY_SECONDS,
      })
      expect(record.outOfRoster, 'premise — a work day at INSERT time').toBe(false)

      // The fixture converts the 15th to rest and drains NOTHING — the queue is dirtied
      // (0201:280-283) and nobody consumed it. 0301's triggers fire on attendance_record writes
      // only (PD-150), so the flag is stale by construction here.
      await seedPatternDays(world.patternId, [{ date: THE_HOLIDAY, day_kind: 'rest', seconds: 0, shift_type_id: null }])
      expect(await readOutOfRoster(record.id), 'stale — nothing drained').toBe(false)
      expect(await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster, world.contractId)).toBe(true)

      // Only the drain moves it (out-of-roster.spec.ts clause two's own claim) — by hand here.
      const moved = await withTransaction((tx) => drainAttendanceOutOfRoster(tx))
      expect(moved).toBe(1)
      expect(await readOutOfRoster(record.id)).toBe(true)
      expect(await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster, world.contractId)).toBe(false)
    })

    it('the registry (PD-335): a registered hook runs inside drainRefreshQueue’s OWN transaction — a doomed drain rolls the hook’s work back — and the projection consumer may not register', async () => {
      const world = await buildWorld()
      await seedAssignmentFixture({
        employmentContractId: world.contractId,
        departmentId: world.departmentId,
        rosterPatternId: world.patternId,
        validFrom: JULY_START,
        validTo: AUGUST_START,
      })
      expect(await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster, world.contractId)).toBe(true)

      // A spy that does the real drain's work AND records the transaction it ran on.
      const seen: string[] = []
      const previous = registerRefreshDrainHook(REFRESH_CONSUMERS.attendanceOutOfRoster, async (tx) => {
        const { rows } = await tx.query<{ txid: string }>('SELECT txid_current()::text AS txid')
        seen.push(rows[0]?.txid ?? '')
        await drainAttendanceOutOfRoster(tx)
      })
      try {
        expect(
          () => registerRefreshDrainHook(REFRESH_CONSUMERS.rosteringProjection, async () => undefined),
          'the projection consumer IS drainRefreshQueue',
        ).toThrow(/projection consumer/)

        // DOOMED: the drain runs, the hook consumes the pair, then the transaction rolls back —
        // the consumption row must roll back with it (the same `tx`, PD-335), so the pair is
        // still outstanding and the flag untouched.
        await expect(
          withTransaction(async (tx) => {
            const { rows } = await tx.query<{ txid: string }>('SELECT txid_current()::text AS txid')
            await drainRefreshQueue(tx)
            expect(seen, 'the hook ran once, on the caller’s own transaction').toEqual([rows[0]?.txid])
            throw new Error('doomed on purpose')
          }),
        ).rejects.toThrow('doomed on purpose')
        expect(
          await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster, world.contractId),
          'a rolled-back drain leaves the hook’s consumption rolled back too',
        ).toBe(true)

        // COMMITTED: the same drain, committed, consumes it — once per drain.
        seen.length = 0
        await withTransaction((tx) => drainRefreshQueue(tx))
        expect(seen).toHaveLength(1)
        expect(await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster, world.contractId)).toBe(false)
        expect(await outstandingFor(REFRESH_CONSUMERS.rosteringProjection, world.contractId)).toBe(false)
      } finally {
        // Put back EXACTLY what was registered before the spy — the production hook once the
        // module registers it at boot (PD-335), or nothing today — so the end-to-end case
        // above is red or green for the CODE's reason whatever order vitest runs this
        // describe in (a `finally` that installed the real drain here would have made that
        // case green without the lane's registration).
        if (previous) registerRefreshDrainHook(REFRESH_CONSUMERS.attendanceOutOfRoster, previous)
        else unregisterRefreshDrainHook(REFRESH_CONSUMERS.attendanceOutOfRoster)
      }
    })

    it('the registry (PD-335, review B): the hooks run even when the PROJECTION has nothing outstanding — a consumer registered late still gets its pair — and a hook that throws names its consumer and leaves the pair outstanding', async () => {
      const world = await buildWorld()
      await seedAssignmentFixture({
        employmentContractId: world.contractId,
        departmentId: world.departmentId,
        rosterPatternId: world.patternId,
        validFrom: JULY_START,
        validTo: AUGUST_START,
      })
      // Whatever is registered today (the production hook once the module registers it at
      // boot; nothing before that) is taken OUT for this case, so the first drain serves the
      // projection ONLY and the attendance pair stays outstanding — exactly the state a
      // consumer registered late (or a drain run before boot finished) leaves behind.
      const previous = registerRefreshDrainHook(REFRESH_CONSUMERS.attendanceOutOfRoster, async () => undefined)
      unregisterRefreshDrainHook(REFRESH_CONSUMERS.attendanceOutOfRoster)
      try {
        await withTransaction((tx) => drainRefreshQueue(tx))
        expect(await outstandingFor(REFRESH_CONSUMERS.rosteringProjection, world.contractId), 'the projection consumed July').toBe(false)
        expect(
          await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster, world.contractId),
          'nobody drained the attendance consumer — its pair is still outstanding',
        ).toBe(true)

        // Now the hook is registered and the drain has NOTHING outstanding for the projection:
        // the hook must still run (the early `rows.length === 0` path must not skip it —
        // review B's mutation M1) and consume the attendance pair.
        const seen: string[] = []
        registerRefreshDrainHook(REFRESH_CONSUMERS.attendanceOutOfRoster, async (tx) => {
          seen.push('ran')
          await drainAttendanceOutOfRoster(tx)
        })
        const written = await withTransaction((tx) => drainRefreshQueue(tx))
        expect(written, 'the projection had nothing to refresh').toBe(0)
        expect(seen, 'the hook ran although the projection had zero outstanding pairs').toEqual(['ran'])
        expect(await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster, world.contractId)).toBe(false)

        // A hook that THROWS: the drain rejects with the CONSUMER named (review B: a holiday
        // route that 500s because the attendance drain failed must not read like a projection
        // failure), and the pair it would have consumed stays outstanding — re-dirty first so
        // there is a pair to leave behind.
        await seedPatternDays(world.patternId, [{ date: dateOf(JULY, 20), day_kind: 'rest', seconds: 0, shift_type_id: null }])
        expect(await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster, world.contractId)).toBe(true)
        registerRefreshDrainHook(REFRESH_CONSUMERS.attendanceOutOfRoster, async () => {
          throw new Error('attendance drain exploded on purpose')
        })
        const failure = await withTransaction((tx) => drainRefreshQueue(tx)).then(
          () => null,
          (error: unknown) => error,
        )
        expect(failure, 'a throwing hook rejects the whole drain').toBeInstanceOf(Error)
        expect((failure as Error).message, 'the CONSUMER is named').toMatch(/attendance_out_of_roster/)
        expect(((failure as Error).cause as Error | undefined)?.message, 'the hook\'s own error travels as the cause').toMatch(/exploded on purpose/)
        expect(
          await outstandingFor(REFRESH_CONSUMERS.attendanceOutOfRoster, world.contractId),
          'the throw rolled the drain back — the pair is still outstanding for the next attempt',
        ).toBe(true)
        expect(
          await outstandingFor(REFRESH_CONSUMERS.rosteringProjection, world.contractId),
          'and the projection\'s own consumption rolled back with it — one tx',
        ).toBe(true)
      } finally {
        if (previous) registerRefreshDrainHook(REFRESH_CONSUMERS.attendanceOutOfRoster, previous)
        else unregisterRefreshDrainHook(REFRESH_CONSUMERS.attendanceOutOfRoster)
      }
    })
  })
})

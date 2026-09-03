import type { CreateHolidayInput, HolidayRow } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  JULY,
  PHOSPHATE_ANCHOR,
  requiredSecondsOf,
  rosterSecondsOf,
  seedAssignmentFixture,
  seedHolidayFixture,
  seedCycleFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  weekdayMonth,
  type DaySpec,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-2 exit gate, `gate.md` §2, the row this file is named in:
 *
 *   > adding a holiday flips the affected `pattern_day.day_kind` to `public_holiday` and
 *   > leaves `seconds` unchanged; المطلوب drops by that day's seconds, `roster_hours` does
 *   > not change; removing it (archival) restores
 *
 * ## A holiday change touches day KINDS and nothing else
 *
 * `spec.md` §2.6 is the sentence this file exists to hold to: the internal payroll effect
 * of a holiday is binding, and it is «`pattern_day.day_kind = public_holiday` on generation
 * and on holiday change → regeneration of the affected slices' day kinds only, **never
 * their seconds**». The seconds are what the pattern would have demanded of the day, and
 * they do not stop being that because the day became a holiday. That is exactly what
 * `roster_hours` is for (`BR-6a`, PRD §5.5.2), and it is why migration 0200 gives
 * `pattern_day` one `seconds` column rather than one per quantity.
 *
 * ## The corpus failure it is about
 *
 * PRD-INV-22. v1.0 had ONE WORD for two quantities, and a public holiday was therefore
 * counted twice in one report and not at all in the next — PRD §5.5.3 tabulates 619.35 JOD
 * against a 600 salary. This file is the same defect approached from the WRITE side: not
 * "do the two reads differ" (`invariants/inv-22.spec.ts` owns that) but "does the write
 * that creates the difference move one number and leave the other alone". A holiday
 * service that zeroed the day's `seconds` while flipping its kind would satisfy المطلوب
 * exactly and silently take 8 h out of the denominator `BR-6a` prorates rest pay against —
 * and every المطلوب assertion in this repository would stay green.
 *
 * So the case is arranged around ONE month where the two quantities START EQUAL. July 2026
 * with Fridays off is 26 work days at 8 h, so المطلوب and `roster_hours` are both 208 h
 * before anything happens. Every later assertion is a departure from that equality, and
 * there is no configuration in which a single walk done twice produces both halves.
 *
 * ## PD-66, and the day the holiday cannot reach
 *
 * A holiday converts a `work` day only. 2026-07-17 is a Friday this pattern rests, and a
 * holiday on it changes nothing whatever — the pattern demanded nothing of that day and a
 * holiday cannot make it demand something. Cementra's Friday 29 May 2026 is the real
 * instance: blank in the roster, stamped `PH` in the corpus's helper row, and worth eight
 * hours nobody was ever asked to work if anyone transcribes it literally.
 *
 * ## Archival, not deletion
 *
 * `BR-22` (requirements.md §328) makes a holiday a calendar entry — data, not a rule — and
 * `INV-10` means the way to take one back is to archive it. `holiday.archived_at` exists
 * for that (migration 0200) and there is no DELETE grant on the table for anybody. The
 * route asserted below is `POST /api/holidays/{id}/archive`, which is this repository's
 * archival convention (`POST /clients/{id}/archive`, `POST /job-titles/{id}/archive`,
 * phase 1) — **`spec.md` §4's endpoint table does not list it and `HolidayService` in
 * `api/src/operations/rostering/index.ts` has no `archive` method**, so P2-T07 owes both.
 * The gate row asks for the behaviour and there is no other shape in this codebase for it.
 *
 * Red until **P2-T07** (`/api/holidays`, and the regeneration of day kinds behind it) and
 * **P2-T09** (`GET /api/required-hours`, `GET /api/roster-hours`, and the refresh that
 * fills `rostering_projection`).
 */

// ------------------------------------------------------------------ golden numbers
//
// Every one is written as a literal and derived in its comment (CONVENTIONS §5). The
// fixture's own `requiredSecondsOf` / `rosterSecondsOf` appear ONCE, in the floor
// assertion, compared AGAINST these literals — a check that the month seeded is the month
// described, in that direction and never the other.

/** July 2026 has 31 days and five Fridays — 3, 10, 17, 24, 31 — so 26 days the pattern wants. */
const JULY_START = '2026-07-01'
const JULY_FRIDAYS = ['2026-07-03', '2026-07-10', '2026-07-17', '2026-07-24', '2026-07-31']

/** ISO weekday 5. The corpus's monthly patterns rest on Friday and work everything else. */
const FRIDAY = 5

/** The 26 days the pattern demands, before any holiday exists. */
const PATTERN_WORK_DAYS = 26

/** One eight-hour day. The whole of the movement this file measures. */
const DAY_SECONDS = 28_800

/** 26 × 8 h = 208 h. المطلوب AND `roster_hours`, equal, because there is no holiday yet. */
const BASELINE_SECONDS = 748_800

/** 25 × 8 h = 200 h. 748,800 − 28,800: the day's own seconds, and nothing else. */
const REQUIRED_AFTER_HOLIDAY_SECONDS = 720_000

/** A Wednesday, and a day this pattern works. The holiday has something to convert. */
const THE_HOLIDAY = '2026-07-15'

/** A Friday, and a day this pattern rests. PD-66: the holiday has nothing to convert. */
const THE_REST_FRIDAY = '2026-07-17'

/** The second pattern's month. It does not contain 2026-07-15 and is never touched. */
const AUGUST = '2026-08'

const HOLIDAY_NAME_AR = 'عطلة رسمية — تجربة البوابة'

// --------------------------------------------------------------------- the world

type World = {
  /** The 2026 calendar, seeded EMPTY: this spec is about what changes when one arrives. */
  calendarId: string
  /** July 2026, eight-hour days, Fridays off. The pattern the holiday converts. */
  julyPatternId: string
  /** August 2026, same shape. Does not cover the holiday's date and must stay untouched. */
  augustPatternId: string
  /** Live from 2026-01-01, open-ended, on the July pattern for the whole month. */
  contractId: string
  /** The July shape as the fixture built it, for the floor assertion only. */
  julyDays: DaySpec[]
}

async function buildWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture({ siteId: org.siteId })

  // A calendar with no holidays in it. `seedHolidayFixture` defaults to the corpus's
  // six-day May block; an empty `dates` gives the bare 2026 calendar row that
  // `POST /api/holidays` needs a `calendar_id` for, and nothing else.
  const calendar = await seedHolidayFixture({ dates: [], unconfirmed: false })

  const julyDays = weekdayMonth(JULY, {
    hours: 8,
    restWeekdays: [FRIDAY],
    shiftTypeId: shifts.officeId,
  })
  const july = await seedPatternFixture({
    n: 1,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    code: 'M-2026-07',
    nameAr: 'شهري ٨ ساعات — تموز',
    days: julyDays,
  })

  // The control for the affected count. Same site, same department, same eight-hour shape
  // — everything the same except the month, so «it was not counted» can only be about the
  // date and not about scope.
  const august = await seedPatternFixture({
    n: 2,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    code: 'M-2026-08',
    nameAr: 'شهري ٨ ساعات — آب',
    days: weekdayMonth(AUGUST, {
      hours: 8,
      restWeekdays: [FRIDAY],
      shiftTypeId: shifts.officeId,
    }),
  })

  const assignment = await seedAssignmentFixture({
    n: 1,
    rosterPatternId: july.id,
    validFrom: JULY_START,
  })

  return {
    calendarId: calendar.calendarId,
    julyPatternId: july.id,
    augustPatternId: august.id,
    contractId: assignment.employmentContractId,
    julyDays,
  }
}

// ------------------------------------------------------------------- the endpoints

type ListResponse<T> = { rows: T[]; total_row_count: number; totals: Record<string, unknown> }

function holidayBody(calendarId: string, date: string): CreateHolidayInput {
  return {
    calendar_id: calendarId,
    date,
    name_ar: HOLIDAY_NAME_AR,
    // One day, so no block id — migration 0200's `holiday_block_shape` CHECK and the
    // schema's own refinement both hold `(length_days = 1) = (block_id IS NULL)`.
    block_id: null,
    length_days: 1,
    day_index: 1,
    unconfirmed: false,
  }
}

async function addHoliday(agent: Agent, calendarId: string, date: string): Promise<HolidayRow> {
  const response = await agent.post('/api/holidays').send(holidayBody(calendarId, date))
  expect(response.status, response.text).toBe(201)
  return response.body as HolidayRow
}

async function archiveHoliday(agent: Agent, holidayId: string): Promise<HolidayRow> {
  const response = await agent.post(`/api/holidays/${holidayId}/archive`).send({})
  expect(response.status, response.text).toBe(201)
  return response.body as HolidayRow
}

async function requiredSeconds(agent: Agent, contractId: string): Promise<number> {
  const response = await agent
    .get('/api/required-hours')
    .query({ contract: contractId, period: JULY, face: 'payroll' })
  expect(response.status, response.text).toBe(200)
  const body = response.body as ListResponse<{ required: { seconds: number } }>
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/required-hours?contract=${contractId} returned no row`)
  return row.required.seconds
}

async function rosterSeconds(agent: Agent, contractId: string): Promise<number> {
  const response = await agent
    .get('/api/roster-hours')
    .query({ contract: contractId, period: JULY })
  expect(response.status, response.text).toBe(200)
  const body = response.body as ListResponse<{ roster: { seconds: number } }>
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/roster-hours?contract=${contractId} returned no row`)
  return row.roster.seconds
}

// ------------------------------------------------------------------- the database

type PatternDay = { day_kind: string; seconds: number }

async function patternDayOn(patternId: string, date: string): Promise<PatternDay | undefined> {
  const { rows } = await ownerPool().query<PatternDay>(
    `SELECT day_kind, seconds
       FROM pattern_day
      WHERE roster_pattern_id = $1 AND date = $2::date`,
    [patternId, date],
  )
  return rows[0]
}

/**
 * A whole-table snapshot, row by row, WHOLE ROW.
 *
 * `to_jsonb(pd)` rather than a hand-written column list, so a column added to `pattern_day`
 * next year is compared without anybody remembering to add it here — «byte-identical» is
 * the claim and a chosen subset of columns is a weaker one.
 */
type RowSnapshot = { key: string; json: string }

async function patternDaySnapshot(): Promise<RowSnapshot[]> {
  const { rows } = await ownerPool().query<{ key: string; row: Record<string, unknown> }>(
    `SELECT pd.roster_pattern_id || '|' || to_char(pd.date, 'YYYY-MM-DD') AS key,
            to_jsonb(pd) AS row
       FROM pattern_day pd
      ORDER BY pd.roster_pattern_id, pd.date`,
  )
  return rows.map((row) => ({ key: row.key, json: JSON.stringify(row.row) }))
}

async function patternSnapshot(): Promise<RowSnapshot[]> {
  const { rows } = await ownerPool().query<{ key: string; row: Record<string, unknown> }>(
    'SELECT rp.id AS key, to_jsonb(rp) AS row FROM roster_pattern rp ORDER BY rp.id',
  )
  return rows.map((row) => ({ key: row.key, json: JSON.stringify(row.row) }))
}

/** Every key whose row is not identical in the two snapshots — added, removed or edited. */
function changedKeys(before: readonly RowSnapshot[], after: readonly RowSnapshot[]): string[] {
  const was = new Map(before.map((row) => [row.key, row.json]))
  const is = new Map(after.map((row) => [row.key, row.json]))
  return [...new Set([...was.keys(), ...is.keys()])]
    .filter((key) => was.get(key) !== is.get(key))
    .toSorted()
}

type ProjectionRow = { required_seconds: number; roster_seconds: number }

async function projectionRow(contractId: string): Promise<ProjectionRow | undefined> {
  const { rows } = await ownerPool().query<ProjectionRow>(
    `SELECT required_seconds, roster_seconds
       FROM rostering_projection
      WHERE employment_contract_id = $1 AND period = $2 AND face = 'payroll'`,
    [contractId, JULY],
  )
  return rows[0]
}

// ---------------------------------------------------------------------- the specs

describe('phase-2 gate · the July the holiday lands on', () => {
  // The floor, before anything is seeded and before an endpoint is called. Every assertion
  // in this file is about a movement of 28,800 s, and two totals over the wrong month can
  // differ by 28,800 s for reasons that have nothing to do with a public holiday.

  it('is 26 eight-hour days with five Fridays off and no holiday anywhere in it', () => {
    const days = weekdayMonth(JULY, { hours: 8, restWeekdays: [FRIDAY] })
    const rest = days.filter((day) => day.day_kind === 'rest')
    const work = days.filter((day) => day.day_kind === 'work')

    expect(days, 'July has 31 days').toHaveLength(31)
    expect(rest.map((day) => day.date), 'five Fridays, and nothing else rests').toEqual(
      JULY_FRIDAYS,
    )
    expect(work, 'the other 26 are days the pattern demands').toHaveLength(PATTERN_WORK_DAYS)
    expect(
      days.filter((day) => day.day_kind === 'public_holiday'),
      'the month starts with no holiday in it — that is what makes the two totals equal',
    ).toEqual([])
    expect(
      days.find((day) => day.date === THE_HOLIDAY)?.day_kind,
      '2026-07-15 is a Wednesday this pattern works, so a holiday has something to convert',
    ).toBe('work')
    expect(
      days.find((day) => day.date === THE_REST_FRIDAY)?.day_kind,
      '2026-07-17 is a Friday this pattern rests, so PD-66 has something to refuse',
    ).toBe('rest')
  })

  it('makes المطلوب and roster_hours the SAME 208 h before the holiday arrives', () => {
    const days = weekdayMonth(JULY, { hours: 8, restWeekdays: [FRIDAY] })

    expect(requiredSecondsOf(days), 'المطلوب over the seeded shape: 26 × 8 h').toBe(
      BASELINE_SECONDS,
    )
    expect(rosterSecondsOf(days), 'what the pattern demanded over it: the same 26 × 8 h').toBe(
      BASELINE_SECONDS,
    )
    expect(
      BASELINE_SECONDS - REQUIRED_AFTER_HOLIDAY_SECONDS,
      'and the departure the rest of this file measures is one day: 28,800 s',
    ).toBe(DAY_SECONDS)
  })
})

describe('phase-2 gate · a holiday change moves the day KIND and nothing else', () => {
  let app: TestApp
  let world: World
  let agent: Agent

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    // Per TEST, never in `beforeAll`: `test/setup.ts` truncates in a `beforeEach`, and that
    // takes the `user_account` row `asStaff()` seeds with it.
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('starts with المطلوب and roster_hours equal at 208 h', async () => {
    // The baseline the rest of the case moves away from. Stated over the ENDPOINTS and not
    // only over the fixture, because an implementation that always returned the PH-exclusive
    // walk for both would agree with the fixture here and disagree three cases down.
    expect(
      await requiredSeconds(agent, world.contractId),
      'no holiday exists yet, so المطلوب is the whole 26 days',
    ).toBe(BASELINE_SECONDS)
    expect(
      await rosterSeconds(agent, world.contractId),
      'and roster_hours is the same number — they part only when a holiday parts them',
    ).toBe(BASELINE_SECONDS)

    const { rows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM pattern_day
        WHERE roster_pattern_id = $1 AND day_kind = 'public_holiday'`,
      [world.julyPatternId],
    )
    expect(
      Number(rows[0]?.count ?? '0'),
      'and the database agrees: not one public_holiday day in the pattern',
    ).toBe(0)
  })

  it('flips the affected pattern_day to public_holiday and leaves its 28,800 s alone', async () => {
    await addHoliday(agent, world.calendarId, THE_HOLIDAY)

    const day = await patternDayOn(world.julyPatternId, THE_HOLIDAY)
    expect(day?.day_kind, 'the internal payroll effect of a holiday is binding (FR-FRI-11)').toBe(
      'public_holiday',
    )
    expect(
      day?.seconds,
      'the hours are what the pattern WOULD have demanded and a holiday does not erase ' +
        'them — spec §2.6: day kinds only, never their seconds',
    ).toBe(DAY_SECONDS)
  })

  it('drops المطلوب by that day’s seconds and leaves roster_hours where it was', async () => {
    await addHoliday(agent, world.calendarId, THE_HOLIDAY)

    const required = await requiredSeconds(agent, world.contractId)
    const roster = await rosterSeconds(agent, world.contractId)

    expect(required, 'a public holiday demands nothing of the employee: 208 h − 8 h = 200 h').toBe(
      REQUIRED_AFTER_HOLIDAY_SECONDS,
    )
    expect(
      roster,
      'the PATTERN still demanded those 8 h, and BR-6a prorates rest pay against that',
    ).toBe(BASELINE_SECONDS)
    expect(
      roster - required,
      'one number moved and the other did not — PRD-INV-22 is the whole reason this gap exists',
    ).toBe(DAY_SECONDS)
  })

  it('changes exactly ONE pattern_day row in the whole database, in day_kind only', async () => {
    const daysBefore = await patternDaySnapshot()
    const patternsBefore = await patternSnapshot()
    expect(
      daysBefore.length,
      'July (31) and August (31) — a comparison over an empty table proves nothing',
    ).toBe(62)
    expect(patternsBefore, 'two patterns, and only one of them covers the holiday').toHaveLength(2)

    await addHoliday(agent, world.calendarId, THE_HOLIDAY)

    const daysAfter = await patternDaySnapshot()
    const patternsAfter = await patternSnapshot()

    // The positive control and the assertion in one: the comparator is fed a REAL change
    // and names it. A `changedKeys` that had stopped seeing anything would report `[]` here
    // and fail, rather than reporting `[]` below and passing forever.
    expect(
      changedKeys(daysBefore, daysAfter),
      'one row moved: the July pattern’s 2026-07-15 and no other row anywhere',
    ).toEqual([`${world.julyPatternId}|${THE_HOLIDAY}`])

    // …and what moved inside that one row is the kind. Its seconds, its shift type, its
    // boundary flags are all still whatever they were.
    const before = daysBefore.find((row) => row.key === `${world.julyPatternId}|${THE_HOLIDAY}`)
    const after = daysAfter.find((row) => row.key === `${world.julyPatternId}|${THE_HOLIDAY}`)
    expect(
      after?.json.replace('"day_kind":"public_holiday"', '"day_kind":"work"'),
      'the row differs from its old self in the day_kind literal and in nothing else',
    ).toBe(before?.json)

    // `[]` here means something only because the SAME comparator returned one key two
    // assertions ago: it is demonstrably still looking.
    expect(
      changedKeys(patternsBefore, patternsAfter),
      'and no roster_pattern row was touched at all — a holiday is not a plan change ' +
        '(spec §2.6: the affected slices’ day kinds only)',
    ).toEqual([])
  })

  it('counts the patterns it actually converted, and August is not one of them', async () => {
    const created = await addHoliday(agent, world.calendarId, THE_HOLIDAY)

    expect(
      created.affected_pattern_count,
      'one live pattern carries a public_holiday day on 2026-07-15 — the August pattern ' +
        'shares the site, the department and the shape, and does not contain the date',
    ).toBe(1)
    expect(created.date, 'the row is about the day that was posted').toBe(THE_HOLIDAY)
    expect(created.archived_at, 'a freshly created holiday is live').toBeNull()

    // The count is read back off the stored row too, so it is a property of the holiday and
    // not a number the create response happened to carry.
    const fetched = await agent.get(`/api/holidays/${created.id}`)
    expect(fetched.status, fetched.text).toBe(200)
    expect(
      (fetched.body as HolidayRow).affected_pattern_count,
      'A-8 shows this number, and it must survive the round trip',
    ).toBe(1)

    const august = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM pattern_day
        WHERE roster_pattern_id = $1 AND day_kind <> 'rest' AND seconds <> $2`,
      [world.augustPatternId, DAY_SECONDS],
    )
    expect(
      Number(august.rows[0]?.count ?? '0'),
      'every August day is still an eight-hour day or a rest day',
    ).toBe(0)
    const augustHolidays = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM pattern_day
        WHERE roster_pattern_id = $1 AND day_kind = 'public_holiday'`,
      [world.augustPatternId],
    )
    expect(
      Number(augustHolidays.rows[0]?.count ?? '0'),
      'and not one of them became a holiday',
    ).toBe(0)
  })

  it('does nothing at all on a rest Friday — PD-66', async () => {
    const daysBefore = await patternDaySnapshot()

    const created = await addHoliday(agent, world.calendarId, THE_REST_FRIDAY)

    const day = await patternDayOn(world.julyPatternId, THE_REST_FRIDAY)
    expect(
      day?.day_kind,
      'a holiday converts a WORK day only: the pattern demanded nothing of 2026-07-17 and ' +
        'a holiday cannot make it demand something',
    ).toBe('rest')
    expect(
      day?.seconds,
      'and crediting a blank Friday with eight hours is how roster_hours inflates by a day ' +
        'nobody was ever asked to work (Cementra, 2026-05-29)',
    ).toBe(0)

    const daysAfter = await patternDaySnapshot()
    expect(daysBefore, 'July and August — an empty snapshot would compare equal to itself')
      .toHaveLength(62)
    expect(changedKeys(daysBefore, daysAfter), 'not one pattern_day row moved').toEqual([])

    // The control for the line above. Fed the very change PD-66 forbids — the rest Friday
    // turned into a holiday — the comparator names it. Without this, `[]` is what a
    // comparator that had stopped looking would also report, every time, forever.
    const fridayKey = `${world.julyPatternId}|${THE_REST_FRIDAY}`
    const perturbed: RowSnapshot[] = daysAfter.map((row) =>
      row.key === fridayKey
        ? { key: row.key, json: row.json.replace('"day_kind":"rest"', '"day_kind":"public_holiday"') }
        : row,
    )
    expect(
      changedKeys(daysBefore, perturbed),
      'the comparator is live: shown the conversion PD-66 forbids, it reports it',
    ).toEqual([`${world.julyPatternId}|${THE_REST_FRIDAY}`])
    expect(
      created.affected_pattern_count,
      'the count is of patterns the holiday CONVERTED, not of patterns whose period ' +
        'contains the date',
    ).toBe(0)

    expect(
      await requiredSeconds(agent, world.contractId),
      'المطلوب is untouched: 208 h',
    ).toBe(BASELINE_SECONDS)
    expect(
      await rosterSeconds(agent, world.contractId),
      'and so is roster_hours — both quantities are exactly where they were',
    ).toBe(BASELINE_SECONDS)
  })

  it('restores the work day and both numbers when the holiday is archived', async () => {
    const created = await addHoliday(agent, world.calendarId, THE_HOLIDAY)
    expect(
      await requiredSeconds(agent, world.contractId),
      'the premise: المطلوب has actually moved before anything is taken back',
    ).toBe(REQUIRED_AFTER_HOLIDAY_SECONDS)

    const archived = await archiveHoliday(agent, created.id)
    expect(archived.archived_at, 'the response says the row was archived, not that it vanished')
      .not.toBeNull()

    const day = await patternDayOn(world.julyPatternId, THE_HOLIDAY)
    expect(day?.day_kind, 'the day goes back to being a day the pattern demands').toBe('work')
    expect(day?.seconds, 'carrying the same 8 h it never stopped carrying').toBe(DAY_SECONDS)

    expect(
      await requiredSeconds(agent, world.contractId),
      'المطلوب is 208 h again — the whole 26 days',
    ).toBe(BASELINE_SECONDS)
    expect(
      await rosterSeconds(agent, world.contractId),
      'and roster_hours, which never moved, is still 208 h',
    ).toBe(BASELINE_SECONDS)
  })

  it('archives rather than deletes: the row is still in the calendar afterwards', async () => {
    // INV-10. There is no DELETE grant on `holiday` for anybody, and a calendar that can
    // forget it ever held a day is a calendar that cannot explain last May's payroll.
    const created = await addHoliday(agent, world.calendarId, THE_HOLIDAY)
    await archiveHoliday(agent, created.id)

    const { rows } = await ownerPool().query<{
      id: string
      date: string
      archived_at: string | null
      count: string
    }>(
      `SELECT id, to_char(date, 'YYYY-MM-DD') AS date, archived_at,
              count(*) OVER ()::text AS count
         FROM holiday
        WHERE calendar_id = $1`,
      [world.calendarId],
    )

    expect(Number(rows[0]?.count ?? '0'), 'the row that was archived is still there').toBe(1)
    expect(rows[0]?.id, 'the same row, not a replacement').toBe(created.id)
    expect(rows[0]?.date, 'still filed against the day it was declared for').toBe(THE_HOLIDAY)
    expect(
      rows[0]?.archived_at,
      'archival is a column on the row, which is why the row survives it',
    ).not.toBeNull()
  })

  it('refreshed the projection itself — nobody called the refresh by hand', async () => {
    // spec §2.4: المطلوب is refreshed on any holiday change — «a Postgres trigger enqueues
    // refresh for the affected contracts × months; the interactive path awaits it».
    // Migration 0201 routes a holiday change through `pattern_day` and by no other path
    // (`rostering_enqueue_from_pattern_day`'s own comment), so this is the assertion that
    // the trigger fires AND that the request that dirtied the roster waited for it.
    //
    // The GET materialises the baseline row — reading is the only way to reach the
    // projection, because there is no write path (PRD-INV-2). After the POST there is no
    // GET, no `refreshRosteringProjection` call and no queue drain in this test.
    expect(await requiredSeconds(agent, world.contractId)).toBe(BASELINE_SECONDS)

    const before = await projectionRow(world.contractId)
    expect(before?.required_seconds, 'the baseline row is materialised and holds 208 h').toBe(
      BASELINE_SECONDS,
    )
    expect(before?.roster_seconds, 'both quantities, one row, still equal').toBe(BASELINE_SECONDS)

    await addHoliday(agent, world.calendarId, THE_HOLIDAY)

    const after = await projectionRow(world.contractId)
    expect(
      after?.required_seconds,
      'the stored المطلوب moved to 200 h without this test asking it to — a projection that ' +
        'only refreshes when somebody reads it is a stale number waiting for a payroll run',
    ).toBe(REQUIRED_AFTER_HOLIDAY_SECONDS)
    expect(
      after?.roster_seconds,
      'and the stored roster_hours did not move, in the same row, in the same refresh',
    ).toBe(BASELINE_SECONDS)
  })
})

// ============ generation applies the calendar that is already there (spec §2.1)

/**
 * The other half of the same rule, and the half nothing was asserting.
 *
 * Everything above is about a holiday arriving AFTER the days exist: the calendar changes,
 * `day_kind` follows, `seconds` do not move. spec §2.1's generator pseudocode states the
 * mirror case as its final step — «apply holiday_calendar: a date that is a holiday becomes
 * (date, public_holiday, the same seconds)» — for the days that are generated INTO a year
 * whose holidays are already on file.
 *
 * P2-T04's lane reported that it had not implemented that step, reasoning that the
 * retroactive mechanism above owned it. It does not, and the gap is not symmetrical: the
 * conversion runs when a HOLIDAY is created, and nothing runs when a PATTERN is. So a plan
 * generated into a year whose calendar is already populated comes out with every day
 * `work`, and no later event repairs it.
 *
 * That is an ordering trap rather than a visible failure, which is what makes it worth a
 * test: `pnpm db:seed` (P2-T11) loads holidays and generates the Phosphate plan in whatever
 * order the seed happens to run them, and one of the two orders silently produces a year
 * with no public holidays in it at all. Nothing in the corpus fixture would notice — it
 * carries seconds, and PD-66 leaves seconds alone.
 */
describe('phase-2 gate · generating into a year whose holidays already exist', () => {
  let app: TestApp
  let agent: Agent
  let cycleId: string
  let calendarId: string

  const RANGE_FROM = '2026-01-04'
  const RANGE_TO = '2026-01-25'
  /** A Wednesday INSIDE the A-crew's first morning block: a `work` day before the holiday. */
  const WORKING_HOLIDAY = '2026-01-07'
  /** Inside the A crew's rest week — `rest` before, and `rest` after (PD-66). */
  const RESTING_HOLIDAY = '2026-01-14'

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    const org = await seedOrgFixture()
    const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
    const cycles = await seedCycleFixture({ siteId: org.siteId, shifts, anchorDate: PHOSPHATE_ANCHOR })
    cycleId = cycles.fixedMorningId
    // The calendar is populated BEFORE anything is generated — the order this test exists for.
    const calendar = await seedHolidayFixture({
      dates: [WORKING_HOLIDAY, RESTING_HOLIDAY],
      unconfirmed: false,
    })
    calendarId = calendar.calendarId
    ;({ agent } = await app.asStaff())
  })

  it('marks the working day public_holiday and leaves its seconds alone', async () => {
    expect(calendarId, 'the calendar was seeded before the generate call').toBeTruthy()

    const response = await agent
      .post(`/api/cycles/${cycleId}/generate`)
      .send({
        from: RANGE_FROM,
        to: RANGE_TO,
        period_kind: 'date_range',
        crew_offsets: [0],
        pattern_codes: ['A1-PH-TEST'],
      })
    expect(response.status, response.text).toBe(201)

    const patternId = (response.body as { patterns: Array<{ roster_pattern_id: string }> })
      .patterns[0]?.roster_pattern_id
    expect(patternId, 'one crew offset was asked for and one pattern came back').toBeTruthy()

    const working = await patternDayOn(patternId as string, WORKING_HOLIDAY)
    expect(
      working?.day_kind,
      'spec §2.1: a date that is a holiday becomes public_holiday AT GENERATION, not only on change',
    ).toBe('public_holiday')
    expect(
      working?.seconds,
      'and it CARRIES ITS HOURS — the hours the pattern would have demanded (PRD-INV-22)',
    ).toBe(43_200)
  })

  it('leaves a rest day resting — PD-66 holds at generation too', async () => {
    const response = await agent
      .post(`/api/cycles/${cycleId}/generate`)
      .send({
        from: RANGE_FROM,
        to: RANGE_TO,
        period_kind: 'date_range',
        crew_offsets: [0],
        pattern_codes: ['A1-PH-TEST'],
      })
    expect(response.status, response.text).toBe(201)
    const patternId = (response.body as { patterns: Array<{ roster_pattern_id: string }> })
      .patterns[0]?.roster_pattern_id

    const resting = await patternDayOn(patternId as string, RESTING_HOLIDAY)
    expect(
      resting?.day_kind,
      'a holiday converts a WORK day only: the pattern demanded nothing of this one',
    ).toBe('rest')
    expect(resting?.seconds, 'and it stays empty').toBe(0)
  })
})

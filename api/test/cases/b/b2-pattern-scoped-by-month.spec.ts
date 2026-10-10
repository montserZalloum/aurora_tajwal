import type { DayKind, PatternRow, RequiredHoursResponse, RosterHoursResponse } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fixtureId } from '../../fixtures/p0/index.js'
import {
  JULY,
  MAY,
  MAY_PH_BLOCK,
  applyPublicHolidays,
  corpusMonth,
  datesOf,
  isoWeekday,
  requiredSecondsOf,
  seedAssignmentFixture,
  seedContractFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  weekdayMonth,
  type CorpusCell,
  type DaySpec,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * **Case B2** — «`KK` = 31d/248h in May vs 26d/208h in July — same site & people» ⇒
 * *pattern scoping by month* (`docs/requirements.md` §10 line 482; source: Cementra Other
 * 5 vs Cementra Other 7).
 *
 * `gate.md` §2, row `cases/b/b2-pattern-scoped-by-month.spec.ts`, verbatim:
 *
 *   > `KK` at Cementra Other: 31 d / 248 h in May 2026 and 26 d / 208 h in July 2026 are
 *   > two pattern rows; the May row has no rest days (Friday is a workday)
 *
 * ## The corpus failure
 *
 * Two workbooks, two months, one site, one department, substantially one crew. The May
 * sheet's `KK` row carries a plain `8` in all thirty-one cells — the five Fridays
 * included. The July sheet's `KK` row carries `8` on twenty-six days and leaves the five
 * Fridays blank. Nothing in either file says the code changed meaning; the only thing
 * that changed is which workbook it was written in.
 *
 * A system that keys a pattern on its CODE has to pick one of the two, and whichever it
 * picks it is wrong by forty hours a man in every month it picked against. That is BR-14
 * and it is why `roster_pattern` is unique on `(legal_entity, site, department, code,
 * period_start)` and why `period` is MANDATORY on `GET /api/patterns` rather than merely
 * available — a list with no period is a list showing one of the two `KK`s and calling it
 * the pattern.
 *
 * ## Why the May row is the load-bearing half
 *
 * «31 days, no rest» reads like a transcription error, and the fix somebody reaches for is
 * to treat a Friday as rest and call the sheet sloppy. The sibling row in the SAME May
 * workbook is the evidence that it is not: `M` at the same site and the same department
 * rests every Friday and carries the Eid block as `PH`, and it comes to 21 days / 168 h.
 * Whoever wrote that file knew what a Friday was and knew what a `PH` token was, and wrote
 * neither on the `KK` row. Both patterns are seeded here for exactly that reason: the
 * contrast is what makes May's plain eights an authoring decision rather than an omission,
 * and it is the assertion that would catch a «normalise the Fridays» migration.
 *
 * PD-66 shows up in the sibling as well. Friday 2026-05-29 is inside the corpus's PH block
 * (2026-05-25…30) and `M` rests it; the block converts a `work` day only, so 29 May stays
 * `rest` and is not credited with eight hours nobody was ever asked to work.
 *
 * ## What is built from what
 *
 * Both `KK` rows are AUTHORED patterns transcribed cell for cell from the workbook rows
 * through `corpusMonth()`. `POST /cycles/{id}/generate` is never called and no cycle is
 * seeded, so a generator defect can neither make this case pass nor make it fail —
 * `cases/b/b3-phosphate-403-day-plan.spec.ts` is the row that owns the generator.
 *
 * ## Layers
 *
 *   **Green today** (migration `0200_rostering.sql`): the two rows coexist, the unique
 *   index refuses a third `KK` on May's own `period_start`, and the `pattern_day` census
 *   is what the workbooks hold.
 *
 *   **Red until P2-T05**: `PatternService.list` and `GET /api/patterns?site=&department=
 *   &period=` — the list that has to answer with ONE `KK` per period.
 *
 *   **Red until P2-T09**: `GET /api/required-hours` and `GET /api/roster-hours` — the two
 *   projections that have to produce 248 h and 208 h for the same man on the same code at
 *   the same site, out of nothing but the month.
 */

// ------------------------------------------------------------------ golden numbers
//
// Every number below is the corpus's, from `requirements.md` §10 line 482 and the gate row
// above. None comes from an implementation, and the first describe re-derives each of them
// from the transcribed workbook rows before an endpoint is called.

/** The `KK` day: eight hours, in both months. Only the COUNT of days differs. */
const KK_DAY_SECONDS = 28_800

/** May 2026: 31 × 8 h = 248 h. Every day of the month, Fridays included. */
const MAY_SECONDS = 892_800

/** July 2026: 26 × 8 h = 208 h. The five Fridays are rest. */
const JULY_SECONDS = 748_800

/** 248 h − 208 h. Forty hours a man, and the only thing that produced them is the month. */
const THE_MONTHS_DIFFERENCE = 144_000

const MAY_WORK_DAYS = 31
const MAY_REST_DAYS = 0
const JULY_WORK_DAYS = 26
const JULY_REST_DAYS = 5

/** May 2026's Fridays. On the `KK` row every one of them is a plain 8 — that is the case. */
const MAY_FRIDAYS = ['2026-05-01', '2026-05-08', '2026-05-15', '2026-05-22', '2026-05-29'] as const

/** July 2026's Fridays. On the `KK` row every one of them is blank. */
const JULY_FRIDAYS = ['2026-07-03', '2026-07-10', '2026-07-17', '2026-07-24', '2026-07-31'] as const

/** ISO weekday of a Friday (1 = Monday … 7 = Sunday), for the transcription's floor check. */
const FRIDAY = 5

/** The sibling `M`, May 2026: 21 worked days × 8 h = 168 h (`requirements.md` §10, case B1). */
const M_MAY_REQUIRED_SECONDS = 604_800

/** `M` works 26 days; the block takes five of them, and Friday 29 was never one of them. */
const M_MAY_WORK_DAYS = 21
const M_MAY_PH_DAYS = 5
const M_MAY_REST_DAYS = 5

/** The block's five days that `M` was scheduled to work. 2026-05-29 is a Friday and stays rest. */
const M_MAY_PH_DATES = ['2026-05-25', '2026-05-26', '2026-05-27', '2026-05-28', '2026-05-30'] as const

/** Both months are whole for this man: hired long before May, never closed. */
const EMPLOYED_DAYS = 31

const HIRED_BEFORE_MAY = '2026-01-01'
const MAY_FROM = '2026-05-01'
const MAY_TO = '2026-06-01'
const JULY_FROM = '2026-07-01'
const JULY_TO = '2026-08-01'

const UNIQUE_VIOLATION = '23505'

/** «الراجحي-اقسام» — the Cementra Other department both `KK` rows and `M` are filed under. */
const DEPARTMENT_NAME_AR = 'الراجحي-اقسام'
const DEPARTMENT_CODE = 'DEP-CEM-OTHER'

// ------------------------------------------------------- the workbook rows, transcribed
//
// `cells[0]` is day 1. A number is a worked cell; `null` is a blank one. Laid out seven to
// a line so the weekly column is visible: in May the Fridays are the LEFT edge of each
// group and every one of them is an 8; in July they are the third column and every one of
// them is blank. The two arrays are the case, and everything below is arithmetic over them.

/** `KK` · Cementra Other · «الراجحي-اقسام» · May 2026 — a plain 8 in all thirty-one cells. */
const KK_MAY_CELLS: readonly CorpusCell[] = [
  //  1  2  3  4  5  6  7
  8, 8, 8, 8, 8, 8, 8,
  //  8  9 10 11 12 13 14
  8, 8, 8, 8, 8, 8, 8,
  // 15 16 17 18 19 20 21
  8, 8, 8, 8, 8, 8, 8,
  // 22 23 24 25 26 27 28
  8, 8, 8, 8, 8, 8, 8,
  // 29 30 31
  8, 8, 8,
]

/** `KK` · the same site, the same department · July 2026 — the five Fridays are blank. */
const KK_JULY_CELLS: readonly CorpusCell[] = [
  //  1  2     3  4  5  6  7
  8, 8, null, 8, 8, 8, 8,
  //  8  9    10 11 12 13 14
  8, 8, null, 8, 8, 8, 8,
  // 15 16    17 18 19 20 21
  8, 8, null, 8, 8, 8, 8,
  // 22 23    24 25 26 27 28
  8, 8, null, 8, 8, 8, 8,
  // 29 30    31
  8, 8, null,
]

// ----------------------------------------------------------------------- the world

type World = {
  siteId: string
  departmentId: string
  /** `KK`, 2026-05-01 → 2026-05-31. */
  kkMayId: string
  /** `KK`, 2026-07-01 → 2026-07-31. The same code, the same scope, a different period. */
  kkJulyId: string
  /** `M`, 2026-05-01 → 2026-05-31 — the sibling row from the same May workbook. */
  mMayId: string
  /** One man on `KK` in both months: two segments, one code, two answers. */
  kkContractId: string
  /** One man on `M` in May — the contrast, measured through the same projection. */
  mContractId: string
}

/** The `M` row: eight hours every day but Friday, with the corpus's PH block laid over it. */
function mMayFromTheCorpus(shiftTypeId: string): DaySpec[] {
  return applyPublicHolidays(
    weekdayMonth(MAY, { hours: 8, restWeekdays: [FRIDAY], shiftTypeId }),
    MAY_PH_BLOCK,
  )
}

async function buildWorld(): Promise<World> {
  const org = await seedOrgFixture({ siteCode: 'CEM-OTHER' })
  const shifts = await seedShiftTypesFixture({ siteId: org.siteId })

  // The corpus department, seeded here rather than borrowed from the org fixture's
  // «التعبئة»: BR-14's key is (site, DEPARTMENT, code, period), and a case about the last
  // component of that key is clearer when the other three read as the workbook reads.
  const departmentId = fixtureId('DEPTB2', 1)
  await ownerPool().query(
    `INSERT INTO department (id, legal_entity_id, site_id, series_id, name_ar, opened_on, created_by)
     VALUES ($1, $2, $3, $4, $5, $6::date, 'fixture')
     ON CONFLICT DO NOTHING`,
    [departmentId, org.legalEntityId, org.siteId, DEPARTMENT_CODE, DEPARTMENT_NAME_AR, org.validFrom],
  )

  const scope = { siteId: org.siteId, departmentId }

  const kkMay = await seedPatternFixture({
    ...scope,
    n: 1,
    code: 'KK',
    nameAr: 'KK — أيار ٢٠٢٦',
    days: corpusMonth(MAY, KK_MAY_CELLS, shifts.officeId),
  })
  const kkJuly = await seedPatternFixture({
    ...scope,
    n: 2,
    code: 'KK',
    nameAr: 'KK — تموز ٢٠٢٦',
    days: corpusMonth(JULY, KK_JULY_CELLS, shifts.officeId),
  })
  const mMay = await seedPatternFixture({
    ...scope,
    n: 3,
    code: 'M',
    nameAr: 'M — أيار ٢٠٢٦',
    days: mMayFromTheCorpus(shifts.officeId),
  })

  const kkContract = await seedContractFixture({
    ...scope,
    n: 1,
    effectiveFrom: HIRED_BEFORE_MAY,
  })
  const mContract = await seedContractFixture({
    ...scope,
    n: 2,
    effectiveFrom: HIRED_BEFORE_MAY,
  })

  // Two segments for one contract, each covering its own month and pointing at its own
  // monthly row. June holds no `KK` pattern in the corpus and therefore holds no segment
  // here — the gap is honest, and neither asserted month touches it.
  await seedAssignmentFixture({
    n: 1,
    employmentContractId: kkContract.id,
    rosterPatternId: kkMay.id,
    validFrom: MAY_FROM,
    validTo: MAY_TO,
  })
  await seedAssignmentFixture({
    n: 2,
    employmentContractId: kkContract.id,
    rosterPatternId: kkJuly.id,
    validFrom: JULY_FROM,
    validTo: JULY_TO,
  })
  await seedAssignmentFixture({
    n: 3,
    employmentContractId: mContract.id,
    rosterPatternId: mMay.id,
    validFrom: MAY_FROM,
    validTo: MAY_TO,
  })

  return {
    siteId: org.siteId,
    departmentId,
    kkMayId: kkMay.id,
    kkJulyId: kkJuly.id,
    mMayId: mMay.id,
    kkContractId: kkContract.id,
    mContractId: mContract.id,
  }
}

// ------------------------------------------------------------------------- readers

type DayRow = { date: string; day_kind: DayKind; seconds: number }

/** Every `pattern_day` row of one pattern, in date order. */
async function patternDays(rosterPatternId: string): Promise<DayRow[]> {
  const { rows } = await ownerPool().query<DayRow>(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date, day_kind, seconds
       FROM pattern_day
      WHERE roster_pattern_id = $1
      ORDER BY date`,
    [rosterPatternId],
  )
  return rows
}

const datesOfKind = (days: readonly DayRow[], kind: DayKind): string[] =>
  days.filter((day) => day.day_kind === kind).map((day) => day.date)

/** `GET /api/patterns` for one scope and one period — the list BR-14 makes period-mandatory. */
async function patternsAt(
  agent: Agent,
  world: World,
  period: string,
): Promise<{ rows: PatternRow[]; total: number }> {
  const response = await agent
    .get('/api/patterns')
    .query({ site: world.siteId, department: world.departmentId, period })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: PatternRow[]; total_row_count: number }
  return { rows: body.rows, total: body.total_row_count }
}

/** The one row of a list that carries a given code — «one list, one period, one answer». */
function only(rows: readonly PatternRow[], code: string, period: string): PatternRow {
  const matching = rows.filter((row) => row.code === code)
  expect(
    matching.length,
    `${code} must resolve to exactly one pattern at ${period} — that is what BR-14 buys`,
  ).toBe(1)
  return matching[0]!
}

async function requiredHours(
  agent: Agent,
  contractId: string,
  period: string,
): Promise<RequiredHoursResponse> {
  const response = await agent.get('/api/required-hours').query({ contract: contractId, period })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RequiredHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract was asked for and one row must come back').toBe(1)
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/required-hours?contract=${contractId}&period=${period} returned no row`)
  return row
}

async function rosterHours(
  agent: Agent,
  contractId: string,
  period: string,
): Promise<RosterHoursResponse> {
  const response = await agent.get('/api/roster-hours').query({ contract: contractId, period })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RosterHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract was asked for and one row must come back').toBe(1)
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/roster-hours?contract=${contractId}&period=${period} returned no row`)
  return row
}

// --------------------------------------------------------------------------- specs

describe('B2 · the two workbook rows, before an endpoint is called', () => {
  // The floor. Every assertion in this file is arithmetic over the two transcribed arrays,
  // so a typo that shifted a blank cell by one day would move a rest day onto a Thursday
  // and every number below would still look plausible. These three cases pin the
  // transcription to the calendar and to the golden totals first.

  it('transcribes May as thirty-one worked cells, the five Fridays among them', () => {
    expect(KK_MAY_CELLS, 'May 2026 has thirty-one days and the row fills all of them').toHaveLength(31)
    expect(
      KK_MAY_CELLS.filter((cell) => cell === null),
      'no blank cell: the May row has no rest day at all',
    ).toEqual([])

    const days = corpusMonth(MAY, KK_MAY_CELLS)
    const fridays = days.filter((day) => isoWeekday(day.date) === FRIDAY)
    expect(fridays.map((day) => day.date), 'the five Fridays of May 2026').toEqual([...MAY_FRIDAYS])
    for (const friday of fridays) {
      expect(
        friday.day_kind,
        `${friday.date} is a Friday and the sheet still asks for a full day — that is case B2`,
      ).toBe('work')
      expect(friday.seconds, 'eight hours, exactly like the twenty-six days around it').toBe(
        KK_DAY_SECONDS,
      )
    }
  })

  it('transcribes July as twenty-six worked cells with the five Fridays blank', () => {
    expect(KK_JULY_CELLS).toHaveLength(31)

    const days = corpusMonth(JULY, KK_JULY_CELLS)
    expect(
      datesOf(JULY).filter((date) => isoWeekday(date) === FRIDAY),
      'the five Fridays of July 2026',
    ).toEqual([...JULY_FRIDAYS])
    expect(
      days.filter((day) => day.day_kind === 'rest').map((day) => day.date),
      'the blanks fall on the Fridays and on nothing else — a shifted array fails here, ' +
        'not silently four assertions later',
    ).toEqual([...JULY_FRIDAYS])
  })

  it('separates the two months by forty hours before a line of application code runs', () => {
    const may = corpusMonth(MAY, KK_MAY_CELLS)
    const july = corpusMonth(JULY, KK_JULY_CELLS)

    expect(requiredSecondsOf(may), '31 × 8 h = 248 h — `requirements.md` §10 line 482').toBe(
      MAY_SECONDS,
    )
    expect(requiredSecondsOf(july), '26 × 8 h = 208 h — the same line, the other month').toBe(
      JULY_SECONDS,
    )
    expect(
      MAY_SECONDS - JULY_SECONDS,
      'forty hours between two rows that are indistinguishable by code, site and department',
    ).toBe(THE_MONTHS_DIFFERENCE)
  })
})

describe('B2 · two rows, one code, one site, one department', () => {
  let world: World

  beforeEach(async () => {
    world = await buildWorld()
  })

  it('files both months as `roster_pattern` rows differing only in period_start', async () => {
    const { rows } = await ownerPool().query<{
      id: string
      code: string
      scope_site_id: string
      scope_department_id: string | null
      period_start: string
      period_end: string
      authored: boolean
    }>(
      `SELECT id, code, scope_site_id, scope_department_id,
              to_char(period_start, 'YYYY-MM-DD') AS period_start,
              to_char(period_end, 'YYYY-MM-DD') AS period_end,
              authored
         FROM roster_pattern
        WHERE code = 'KK'
        ORDER BY period_start`,
    )

    expect(rows.map((row) => row.id), 'two rows, and neither is a version of the other').toEqual([
      world.kkMayId,
      world.kkJulyId,
    ])
    expect(
      new Set(rows.map((row) => `${row.scope_site_id}|${row.scope_department_id}`)).size,
      'same site, same department: the scope is NOT what distinguishes them',
    ).toBe(1)
    expect(
      rows.map((row) => row.period_start),
      'the period is the only thing that tells them apart, and the index keys on it',
    ).toEqual([MAY_FROM, JULY_FROM])
    expect(rows.map((row) => row.period_end)).toEqual(['2026-05-31', '2026-07-31'])
    expect(
      rows.every((row) => row.authored),
      'both are transcribed from a workbook, so no generator defect can move these numbers',
    ).toBe(true)
  })

  it('accepts a third KK on another period_start and refuses one on May’s', async () => {
    // The positive control for the claim above. `roster_pattern_identity_live` is UNIQUE on
    // (legal_entity, site, COALESCE(department, ''), code, period_start): a June `KK` in the
    // identical scope is accepted, and a SECOND May `KK` is not. Without this pair, "two
    // rows coexist" is an observation about two inserts that happened to succeed, and a
    // schema that had dropped `period_start` from the key would satisfy it.
    await expect(
      seedPatternFixture({
        n: 8,
        code: 'KK',
        nameAr: 'KK — حزيران ٢٠٢٦',
        siteId: world.siteId,
        departmentId: world.departmentId,
        periodStart: '2026-06-01',
        periodEnd: '2026-06-30',
      }),
      'a third month of the same code in the same scope is a third pattern, not a conflict',
    ).resolves.toMatchObject({ code: 'KK', periodStart: '2026-06-01' })

    await expect(
      seedPatternFixture({
        n: 9,
        code: 'KK',
        nameAr: 'KK — أيار ٢٠٢٦ (مكرر)',
        siteId: world.siteId,
        departmentId: world.departmentId,
        periodStart: MAY_FROM,
        periodEnd: '2026-05-31',
      }),
      'the period IS the last component of the key — two KKs cannot share one May',
    ).rejects.toMatchObject({ code: UNIQUE_VIOLATION })
  })

  it('gives the May row thirty-one work days and not one rest day', async () => {
    // The gate row's own clause: «the May row has no rest days (Friday is a workday)».
    const days = await patternDays(world.kkMayId)

    expect(days, 'thirty-one rows reached pattern_day — the floor every count below rests on')
      .toHaveLength(31)
    expect(days.map((day) => day.date), 'one row per day of May, in order').toEqual(datesOf(MAY))
    expect(
      datesOfKind(days, 'work').length,
      'thirty-one work days: the whole month is asked for',
    ).toBe(MAY_WORK_DAYS)
    expect(
      datesOfKind(days, 'rest'),
      'ZERO rest days. Friday is a workday on this row and that is the fact the case exists for',
    ).toEqual([])
    expect(
      datesOfKind(days, 'rest').length,
      'stated as the count too, because a «normalise the Fridays» migration would make it five',
    ).toBe(MAY_REST_DAYS)
    expect(
      datesOfKind(days, 'public_holiday'),
      'and no PH token either — the Eid block is unmarked on this row, unlike its sibling M',
    ).toEqual([])
    expect(
      new Set(days.map((day) => day.seconds)),
      'eight hours on every one of the thirty-one, with no shorter day hiding among them',
    ).toEqual(new Set([KK_DAY_SECONDS]))
  })

  it('gives the July row five rest days, and they are the five Fridays', async () => {
    const days = await patternDays(world.kkJulyId)

    expect(days, 'thirty-one rows for July as well — a rest day is a row, not a gap').toHaveLength(31)
    expect(
      datesOfKind(days, 'rest'),
      'the dates, not merely the count: five rest days on the wrong weekdays would still be five',
    ).toEqual([...JULY_FRIDAYS])
    expect(datesOfKind(days, 'rest').length).toBe(JULY_REST_DAYS)
    expect(datesOfKind(days, 'work').length, 'twenty-six worked days = 208 h').toBe(JULY_WORK_DAYS)
    expect(
      datesOfKind(days, 'work').every((date) => isoWeekday(date) !== FRIDAY),
      'and no Friday survives as work in July — the opposite row from the same code',
    ).toBe(true)

    const census = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM pattern_day
        WHERE roster_pattern_id = ANY($1::text[])`,
      [[world.kkMayId, world.kkJulyId, world.mMayId]],
    )
    expect(
      Number(census.rows[0]?.count ?? '0'),
      'three patterns × thirty-one days: nothing else is in the table to be counted by accident',
    ).toBe(93)
  })
})

describe('B2 · GET /api/patterns answers one period at a time', () => {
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
    // Per TEST: `test/setup.ts` truncates in a `beforeEach` and takes the `user_account`
    // row `asStaff()` seeds with it.
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('returns May’s KK at 2026-05 and July’s at 2026-07, never both', async () => {
    // RED until P2-T05. The list is the screen R-3 renders, and the period control on it is
    // mandatory for this exact reason: a `KK` shown without a month is one of two different
    // rosters and the screen cannot say which.
    const may = await patternsAt(agent, world, MAY)
    const july = await patternsAt(agent, world, JULY)

    const kkInMay = only(may.rows, 'KK', MAY)
    expect(kkInMay.id, 'the May row').toBe(world.kkMayId)
    expect(kkInMay.period_start).toBe(MAY_FROM)
    expect(
      may.rows.map((row) => row.id),
      'July’s KK is not in May’s answer — one list, one period, one answer',
    ).not.toContain(world.kkJulyId)

    const kkInJuly = only(july.rows, 'KK', JULY)
    expect(kkInJuly.id, 'and the other row, from the same query one month later').toBe(
      world.kkJulyId,
    )
    expect(kkInJuly.period_start).toBe(JULY_FROM)
    expect(july.rows.map((row) => row.id)).not.toContain(world.kkMayId)
  })

  it('carries each row’s own period totals: 248 h in May, 208 h in July', async () => {
    // RED until P2-T05. R-4's month strip reads these, and they are the numbers the two
    // sheets hold. A list that answered with the same total for both periods would be a
    // list that resolved the code and then looked up hours somewhere else.
    const kkInMay = only((await patternsAt(agent, world, MAY)).rows, 'KK', MAY)
    const kkInJuly = only((await patternsAt(agent, world, JULY)).rows, 'KK', JULY)

    expect(kkInMay.period_seconds, '31 × 8 h = 248 h').toBe(MAY_SECONDS)
    expect(kkInMay.work_days).toBe(MAY_WORK_DAYS)
    expect(kkInMay.rest_days, 'no rest day on the May row, on the wire as well as in the table').toBe(
      MAY_REST_DAYS,
    )

    expect(kkInJuly.period_seconds, '26 × 8 h = 208 h').toBe(JULY_SECONDS)
    expect(kkInJuly.work_days).toBe(JULY_WORK_DAYS)
    expect(kkInJuly.rest_days).toBe(JULY_REST_DAYS)

    expect(
      kkInMay.period_seconds - kkInJuly.period_seconds,
      'forty hours between two rows one screen would happily show under one name',
    ).toBe(THE_MONTHS_DIFFERENCE)
  })

  it('lists the sibling M beside KK in May and nothing at all in July', async () => {
    // RED until P2-T05. The May workbook holds both rows; the July one holds no `M` for this
    // department. The period filter is on the PATTERN's own period_start…period_end: a
    // pattern is listed in every month that range overlaps (a slice from 23 Sep to 23 Oct
    // answers both — `operations/pattern-list-month-overlap.spec.ts`), and May's M, which
    // ends on 31 May, answers July with nothing.
    const may = await patternsAt(agent, world, MAY)
    const july = await patternsAt(agent, world, JULY)

    expect(
      may.rows.map((row) => row.code).toSorted(),
      'two codes filed in one site, one department and one month',
    ).toEqual(['KK', 'M'])
    expect(may.total, 'and the count agrees with the page (INV-9)').toBe(2)

    expect(july.rows.map((row) => row.code), 'July holds one row, and M is not it').toEqual(['KK'])
    expect(july.total).toBe(1)
  })
})

describe('B2 · المطلوب for one man across both months', () => {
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
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('is 892,800 s in May and 748,800 s in July for the same man on the same code', async () => {
    // RED until P2-T09. The whole case, measured where it costs money: one contract, one
    // pattern code, one site, one department, and forty hours of difference that comes from
    // nothing but which month was asked for.
    const may = await requiredHours(agent, world.kkContractId, MAY)
    const july = await requiredHours(agent, world.kkContractId, JULY)

    expect(may.employment_contract_id, 'the man who was asked about').toBe(world.kkContractId)
    expect(july.employment_contract_id, 'and the same man in the other month').toBe(
      world.kkContractId,
    )
    expect(may.required.seconds, '31 × 8 h = 248 h, Fridays included').toBe(MAY_SECONDS)
    expect(july.required.seconds, '26 × 8 h = 208 h, the five Fridays rested').toBe(JULY_SECONDS)
    expect(
      may.required.seconds - july.required.seconds,
      'forty hours, and a pattern registry keyed on the bare code has no way to produce them',
    ).toBe(THE_MONTHS_DIFFERENCE)

    expect(may.employed_days, 'both months are whole for him — the difference is not the denominator')
      .toBe(EMPLOYED_DAYS)
    expect(july.employed_days).toBe(EMPLOYED_DAYS)
    expect(
      may.absence_reduction.seconds,
      'no absence concession is in play, so 248 h is the roster and only the roster',
    ).toBe(0)
  })

  it('reads roster_hours identically, because neither KK row carries a public holiday', async () => {
    // RED until P2-T09. PRD-INV-22's two quantities part only over `public_holiday` days,
    // and the `KK` rows have none — the May sheet does not mark the Eid block at all. So the
    // two projections must agree here, and the case that separates them is its sibling
    // below and `gates/p2/projection-ph-difference.spec.ts`.
    const mayRequired = await requiredHours(agent, world.kkContractId, MAY)
    const mayRoster = await rosterHours(agent, world.kkContractId, MAY)
    const julyRequired = await requiredHours(agent, world.kkContractId, JULY)
    const julyRoster = await rosterHours(agent, world.kkContractId, JULY)

    expect(mayRoster.roster.seconds, 'the pattern demanded all 248 h and none of it was a holiday')
      .toBe(MAY_SECONDS)
    expect(julyRoster.roster.seconds).toBe(JULY_SECONDS)
    expect(
      mayRoster.roster.seconds - mayRequired.required.seconds,
      'nothing separates the two quantities on a row with no PH day',
    ).toBe(0)
    expect(julyRoster.roster.seconds - julyRequired.required.seconds).toBe(0)
  })

  it('names the pattern each day was read from, and it is a different pattern per month', async () => {
    // RED until P2-T09. The breakdown is what R-7 renders through `<WhyThisNumber>`, and on
    // this case it is the answer to «why is his July forty hours shorter»: every day names
    // the segment it came from, and the two months name two different rows.
    const may = await requiredHours(agent, world.kkContractId, MAY)
    const july = await requiredHours(agent, world.kkContractId, JULY)

    expect(may.breakdown.map((entry) => entry.date), 'thirty-one traced days in May').toEqual(
      datesOf(MAY),
    )
    expect(july.breakdown.map((entry) => entry.date)).toEqual(datesOf(JULY))
    expect(
      may.breakdown.every((entry) => entry.source === 'segment' && entry.pattern_code === 'KK'),
      'every May day came from the covering segment, and the segment’s pattern is KK',
    ).toBe(true)
    expect(
      july.breakdown.every((entry) => entry.source === 'segment' && entry.pattern_code === 'KK'),
      'so is every July day — the CODE is identical and the answer is not',
    ).toBe(true)

    const isMayFriday = new Set<string>(MAY_FRIDAYS)
    const mayFridays = may.breakdown.filter((entry) => isMayFriday.has(entry.date))
    expect(mayFridays.map((entry) => entry.day_kind), 'May’s five Fridays are worked days').toEqual(
      MAY_FRIDAYS.map(() => 'work'),
    )
    expect(
      mayFridays.map((entry) => entry.required_seconds),
      'each of them asks for a full eight hours',
    ).toEqual(MAY_FRIDAYS.map(() => KK_DAY_SECONDS))

    const isJulyFriday = new Set<string>(JULY_FRIDAYS)
    const julyFridays = july.breakdown.filter((entry) => isJulyFriday.has(entry.date))
    expect(julyFridays.map((entry) => entry.day_kind), 'July’s five Fridays are rest').toEqual(
      JULY_FRIDAYS.map(() => 'rest'),
    )
    expect(
      julyFridays.map((entry) => entry.required_seconds),
      'and ask for nothing — the forty hours, day by day',
    ).toEqual(JULY_FRIDAYS.map(() => 0))
  })
})

describe('B2 · the sibling M, which makes May’s Fridays a decision', () => {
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
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('rests every Friday and marks the Eid block, in the very same workbook and month', async () => {
    // GREEN TODAY, and it is the evidence, not decoration. `M` sits at the same site, in the
    // same department, in the same May — and it rests Fridays and writes `PH`. The person
    // who authored these sheets had both tokens available and used neither on `KK`. Delete
    // this case and «31 days, no rest» becomes indistinguishable from a sloppy row.
    const days = await patternDays(world.mMayId)

    expect(days, 'thirty-one rows for M as well').toHaveLength(31)
    expect(
      datesOfKind(days, 'rest'),
      'M rests all five Fridays — including 2026-05-29, which is inside the PH block',
    ).toEqual([...MAY_FRIDAYS])
    expect(
      datesOfKind(days, 'public_holiday'),
      'PD-66: the block converts a `work` day only, so Friday the 29th stays rest and is ' +
        'not credited with eight hours nobody was asked to work',
    ).toEqual([...M_MAY_PH_DATES])
    expect(datesOfKind(days, 'public_holiday').length).toBe(M_MAY_PH_DAYS)
    expect(datesOfKind(days, 'rest').length).toBe(M_MAY_REST_DAYS)
    expect(datesOfKind(days, 'work').length, '21 worked days = 168 h').toBe(M_MAY_WORK_DAYS)

    // The contrast, stated as one comparison rather than left for a reader to assemble.
    const kk = await patternDays(world.kkMayId)
    expect(
      [datesOfKind(kk, 'rest').length, datesOfKind(kk, 'public_holiday').length],
      'and KK, one row away in the same file, has neither a rest day nor a PH token',
    ).toEqual([0, 0])
  })

  it('comes to 168 h of المطلوب against KK’s 248 h in the same month', async () => {
    // RED until P2-T09. Two men, one site, one department, one May — and eighty hours
    // between them, of which forty are rested Fridays and forty are the Eid block leaving
    // المطلوب. `requirements.md` §10 case B1 is where the 168 comes from.
    const m = await requiredHours(agent, world.mContractId, MAY)
    const kk = await requiredHours(agent, world.kkContractId, MAY)

    expect(m.required.seconds, '21 worked days × 8 h = 168 h').toBe(M_MAY_REQUIRED_SECONDS)
    expect(kk.required.seconds, 'and KK, in the same month at the same site, asks for 248 h').toBe(
      MAY_SECONDS,
    )
    expect(
      m.employed_days,
      'both men were live all month: the gap is the roster, never the denominator',
    ).toBe(EMPLOYED_DAYS)

    const holidays = m.breakdown.filter((entry) => entry.day_kind === 'public_holiday')
    expect(holidays.map((entry) => entry.date), 'the block, traced day by day').toEqual([
      ...M_MAY_PH_DATES,
    ])
    for (const holiday of holidays) {
      expect(
        holiday.required_seconds,
        `${holiday.date} is a public holiday and demands nothing of the employee`,
      ).toBe(0)
      expect(
        holiday.roster_seconds,
        `${holiday.date} still cost the pattern its eight hours — BR-6a prorates against that`,
      ).toBe(KK_DAY_SECONDS)
    }
  })
})

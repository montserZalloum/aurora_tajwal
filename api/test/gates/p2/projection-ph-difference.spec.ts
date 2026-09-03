import type { BreakdownEntry, RequiredHoursResponse, RosterHoursResponse } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  MAY,
  MAY_PH_BLOCK,
  PHOSPHATE,
  applyPublicHolidays,
  datesOf,
  phosphateSecondsOn,
  requiredSecondsOf,
  rosterSecondsOf,
  seedAssignmentFixture,
  seedContractFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  type DaySpec,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-2 exit gate, `gate.md` §2 row `gates/p2/projection-ph-difference.spec.ts`:
 *
 *   "for a contract on Phosphate A1 in May 2026 with the two Eid days inside a work
 *    block: المطلوب = fixture value minus the PH days' seconds; `roster_hours` = fixture
 *    value; both restricted to `employed_days` for a contract starting on the 20th"
 *
 * ## «the two Eid days» is six days, and all six are A1 work days
 *
 * `gate.md` says two; `DECISIONS.md`'s «Corpus findings that correct gate.md» table
 * records what the workbooks actually hold — **one contiguous `PH` run at 2026-05-25…30**,
 * in every PH-marking pattern of every May workbook, against `gate.md`'s «2026-05-27 block
 * of 4» and against a `HOLIDAYS_2026` that has no entry for 2026-05-26 at all. `FR-FRI-7`'s
 * 48 h Eid lump agrees: 48 = 6 × 8, and no five-day calendar produces it. The fixture
 * module's `MAY_PH_BLOCK` is those six days and this spec uses them.
 *
 * The six land where the gate row says they land — inside a work block, not straddling
 * rest. A1's May blocks turn over on the boundary Sundays 3, 10, 17, 24 and 31 May
 * (`PHOSPHATE.patterns.A1.six_hour_days`), so the block that entered at the handover on
 * Sunday 2026-05-24 covers 25–30 whole: **A1 works all six of them, at 12 h each.** That
 * is what makes this the case worth gating. A block half on rest days would put PD-66 on
 * trial instead, and the difference between the two projections would be some number
 * nobody could name from the corpus.
 *
 * ## What the two numbers are, and why one report once held both
 *
 * PRD-INV-22. v1.0 had ONE WORD for two quantities and a public holiday came to be counted
 * twice in one report and not at all in the next. Here they are, on one month of one real
 * pattern:
 *
 *   **المطلوب** — 198 h − 72 h = **126 h**. A public holiday demands nothing of the
 *   employee, so the six days leave it entirely.
 *   **`roster_hours`** — **198 h**, the fixture's own May total for A1, because the PATTERN
 *   demanded those six days at their own hours and `BR-6a` prorates rest pay against what
 *   the pattern demanded.
 *
 * They differ by 259,200 s and by nothing else, and the same 259,200 s separates them for a
 * man employed twelve days of the month as for a man employed all thirty-one — the block is
 * six days, not a proportion of a month.
 *
 * ## The world is built from the fixture, never from the generator
 *
 * The pattern's days come from `phosphateSecondsOn('A1', …)` — the committed corpus vector
 * — laid out with `applyPublicHolidays()`, and are written straight to `pattern_day` by
 * `seedPatternFixture`. `POST /cycles/{id}/generate` is never called. This spec is about
 * the two WALKS, and a generator defect must be unable to make it pass or fail;
 * `cases/b/b3-phosphate-403-day-plan.spec.ts` is the row that owns the generator.
 *
 * Red until **P2-T09**: `GET /api/required-hours` and `GET /api/roster-hours` do not exist
 * (no rostering controller is registered), and `refreshRosteringProjection` throws
 * "P2-T09 owes it".
 */

// ------------------------------------------------------------------ golden numbers
//
// Every one of these is the committed corpus fixture's, cross-checked against it by the
// first describe below before a single endpoint is called. None is an implementation's.

/** Jan = 0. May is the sixth column of `monthly_seconds_2026`. */
const MAY_INDEX = 4

/** A1's May 2026 as the fixture holds it: 198 h. `monthly_hours_2026[4]`, and `gate.md`'s own list. */
const MAY_ROSTER_SECONDS = 712_800

/** 198 h − 72 h = 126 h. The six PH days leave المطلوب; nothing else does. */
const MAY_REQUIRED_SECONDS = 453_600

/** The whole of the difference: six PH days × 12 h. */
const PH_BLOCK_SECONDS = 259_200

/** One PH day's own pattern hours. A1 is mid-block on all six, so every one is a full 12 h. */
const PH_DAY_SECONDS = 43_200

/** A boundary Sunday: the crew arriving at 12:00, or leaving at it. 6 h. */
const BOUNDARY_SUNDAY_SECONDS = 21_600

/**
 * From the 20th: the 6 h boundary Sunday on the 24th, six PH days at 12 h, the 6 h
 * boundary Sunday on the 31st. 84 h.
 */
const FROM_20TH_ROSTER_SECONDS = 302_400

/** 84 h − 72 h = 12 h — the two half-shifts and nothing else. */
const FROM_20TH_REQUIRED_SECONDS = 43_200

/** May has 31 days and the contract was live for all of them. */
const EMPLOYED_DAYS_WHOLE_MONTH = 31

/** The 20th to the 31st inclusive. A man hired on the 20th is not short nineteen days' work. */
const EMPLOYED_DAYS_FROM_20TH = 12

const HIRED_BEFORE_MAY = '2026-01-01'
const HIRED_ON_THE_20TH = '2026-05-20'

/** A rest day inside both men's employment — the contrast that gives a PH day its meaning. */
const A_REST_DAY = '2026-05-20'

/** The Sunday the block's own work block entered on. Six hours, and six for both men. */
const THE_BOUNDARY_SUNDAY = '2026-05-24'

// ----------------------------------------------------------------------- the world

type World = {
  /** The A1 May pattern, written from the corpus vector. */
  patternId: string
  /** Live all month: employed_days 31. */
  wholeMonthContractId: string
  /** `effective_from = 2026-05-20`: employed_days 12, on the SAME pattern and the same segment span. */
  fromThe20thContractId: string
}

/**
 * A1's May 2026, cell for cell out of `phosphate-roster-2026.json`, with the corpus's PH
 * block laid over it.
 *
 * A positive cell is a work day at exactly those seconds; a zero is rest. Nothing is
 * inferred: the 6 h Sundays arrive as 21,600 because the fixture says 21,600, not because
 * this file knows about handover moments.
 */
function a1MayFromTheCorpus(shiftTypeId: string | null): DaySpec[] {
  const shape = datesOf(MAY).map((date): DaySpec => {
    const seconds = phosphateSecondsOn('A1', date)
    if (seconds === undefined) throw new Error(`${date} is outside the corpus fixture's range`)
    return seconds > 0
      ? { date, day_kind: 'work', seconds, shift_type_id: shiftTypeId }
      : { date, day_kind: 'rest', seconds: 0, shift_type_id: null }
  })
  return applyPublicHolidays(shape, MAY_PH_BLOCK)
}

async function buildWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture({ siteId: org.siteId })

  const pattern = await seedPatternFixture({
    n: 1,
    code: 'A1',
    nameAr: 'الفوسفات A1 — صباحي ثابت',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    days: a1MayFromTheCorpus(shifts.morningId),
  })

  const wholeMonth = await seedContractFixture({
    n: 1,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    effectiveFrom: HIRED_BEFORE_MAY,
  })
  const fromThe20th = await seedContractFixture({
    n: 2,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    effectiveFrom: HIRED_ON_THE_20TH,
  })

  // BOTH segments span the WHOLE month, open-ended, on the SAME pattern. That is
  // deliberate and it is what makes the second contract's twelve days mean something: the
  // only thing that differs between these two men is `employment_contract.effective_from`,
  // so a walk that bounded itself by the segment instead of by the contract would answer
  // 712,800 / 453,600 / 31 for the second man too — the numbers this same file asserts for
  // the first. There is no configuration in which both sets of assertions hold at once.
  await seedAssignmentFixture({
    n: 1,
    employmentContractId: wholeMonth.id,
    rosterPatternId: pattern.id,
    validFrom: '2026-05-01',
  })
  await seedAssignmentFixture({
    n: 2,
    employmentContractId: fromThe20th.id,
    rosterPatternId: pattern.id,
    validFrom: '2026-05-01',
  })

  return {
    patternId: pattern.id,
    wholeMonthContractId: wholeMonth.id,
    fromThe20thContractId: fromThe20th.id,
  }
}

// ------------------------------------------------------------------- the endpoints

async function requiredHours(agent: Agent, contractId: string): Promise<RequiredHoursResponse> {
  const response = await agent
    .get('/api/required-hours')
    .query({ contract: contractId, period: MAY })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RequiredHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract was asked for and one row must come back').toBe(1)
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/required-hours?contract=${contractId} returned no row`)
  return row
}

async function rosterHours(agent: Agent, contractId: string): Promise<RosterHoursResponse> {
  const response = await agent.get('/api/roster-hours').query({ contract: contractId, period: MAY })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RosterHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract was asked for and one row must come back').toBe(1)
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/roster-hours?contract=${contractId} returned no row`)
  return row
}

const sumRequired = (breakdown: readonly BreakdownEntry[]): number =>
  breakdown.reduce((total, entry) => total + entry.required_seconds, 0)

const sumRoster = (breakdown: readonly BreakdownEntry[]): number =>
  breakdown.reduce((total, entry) => total + entry.roster_seconds, 0)

// ------------------------------------------------------------------------- the specs

describe('phase-2 gate · the corpus month the difference is measured on', () => {
  // The premise, asserted before anything is seeded and before any endpoint is called. If
  // the block landed on A1's rest days the two quantities would coincide, and every
  // assertion below would be satisfiable by ONE walk done twice.

  it('has A1 working all six days of the block at 12 h each, mid-block', () => {
    const days = a1MayFromTheCorpus(null)
    const holidays = days.filter((day) => day.day_kind === 'public_holiday')

    expect(
      holidays.map((day) => day.date),
      'the corpus block is 2026-05-25…30 — six days, not «the two Eid days» and not ' +
        '«2026-05-27 block of 4» (DECISIONS.md, corpus findings that correct gate.md)',
    ).toEqual([...MAY_PH_BLOCK])
    for (const day of holidays) {
      expect(
        day.seconds,
        `${day.date} is mid-block for A1, so the day it took away was a whole 12 h`,
      ).toBe(PH_DAY_SECONDS)
    }
    expect(
      days.filter((day) => day.date === THE_BOUNDARY_SUNDAY).map((day) => day.seconds),
      'the block entered at the handover on Sunday 2026-05-24 — half a shift, and it stays work',
    ).toEqual([BOUNDARY_SUNDAY_SECONDS])
  })

  it('separates the two quantities by 72 h before a line of application code runs', () => {
    const days = a1MayFromTheCorpus(null)

    expect(
      rosterSecondsOf(days),
      "the fixture's own May total for A1 — 198 h, the fifth entry of gate.md's list",
    ).toBe(MAY_ROSTER_SECONDS)
    expect(
      PHOSPHATE.patterns.A1?.monthly_seconds_2026[MAY_INDEX],
      'and the same number the extraction script wrote into the monthly table',
    ).toBe(MAY_ROSTER_SECONDS)
    expect(requiredSecondsOf(days), 'المطلوب is 198 h less the six PH days = 126 h').toBe(
      MAY_REQUIRED_SECONDS,
    )
    expect(
      rosterSecondsOf(days) - requiredSecondsOf(days),
      "the corpus's own shape parts the two quantities by 72 h, so no single walk can " +
        'satisfy both numbers and the endpoints below have something to get wrong',
    ).toBe(PH_BLOCK_SECONDS)
  })
})

describe('phase-2 gate · المطلوب and roster_hours over Phosphate A1, May 2026', () => {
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

  it('wrote the six public-holiday days to pattern_day carrying their hours', async () => {
    // The floor. Both walks read `pattern_day`; if the block never reached the table as
    // `public_holiday` days at 43,200 s, «the two projections differ by exactly the public
    // holidays» is a claim about nothing.
    const { rows } = await ownerPool().query<{ date: string; seconds: number; count: string }>(
      `SELECT to_char(date, 'YYYY-MM-DD') AS date, seconds, count(*) OVER ()::text AS count
         FROM pattern_day
        WHERE roster_pattern_id = $1 AND day_kind = 'public_holiday'
        ORDER BY date`,
      [world.patternId],
    )
    expect(Number(rows[0]?.count ?? '0'), 'six PH days in the pattern, not four and not five').toBe(
      MAY_PH_BLOCK.length,
    )
    expect(
      rows.map((row) => row.date),
      'and they are the six the corpus marks, in order',
    ).toEqual([...MAY_PH_BLOCK])
    expect(
      rows.map((row) => row.seconds),
      'a PH day CARRIES the hours the pattern would have demanded (spec §1.2)',
    ).toEqual(MAY_PH_BLOCK.map(() => PH_DAY_SECONDS))
  })

  it('returns 126 h for المطلوب and 198 h for roster_hours over the whole month', async () => {
    const required = await requiredHours(agent, world.wholeMonthContractId)
    const roster = await rosterHours(agent, world.wholeMonthContractId)

    expect(required.employment_contract_id, 'the row is about the contract that was asked for').toBe(
      world.wholeMonthContractId,
    )
    expect(required.face, 'the payroll face, which is the default and the one payroll reads').toBe(
      'payroll',
    )
    expect(
      required.required.seconds,
      'المطلوب excludes the six PH days: 198 h − 72 h = 126 h',
    ).toBe(MAY_REQUIRED_SECONDS)
    expect(
      roster.roster.seconds,
      "roster_hours keeps them at the day's own pattern hours — the fixture's 198 h, unchanged",
    ).toBe(MAY_ROSTER_SECONDS)

    // The reduction of FR-ROS-4 / case E10 is a DIFFERENT subtraction and it must be zero
    // here, or 126 h could be the wrong walk plus a compensating concession.
    expect(
      required.absence_reduction.seconds,
      'nothing here is absent — the 72 h gap is the holidays and only the holidays',
    ).toBe(0)
    expect(
      required.absence_source,
      'and the honest no-op says its own name rather than returning a silent zero',
    ).toBe('NoAbsences')
  })

  it('differs by exactly the six holidays, and by nothing that scales with the month', async () => {
    const wholeMonthRequired = await requiredHours(agent, world.wholeMonthContractId)
    const wholeMonthRoster = await rosterHours(agent, world.wholeMonthContractId)
    const partialRequired = await requiredHours(agent, world.fromThe20thContractId)
    const partialRoster = await rosterHours(agent, world.fromThe20thContractId)

    expect(
      wholeMonthRoster.roster.seconds - wholeMonthRequired.required.seconds,
      'six PH days × 12 h, and PRD-INV-22 is the statement that this gap exists at all',
    ).toBe(PH_BLOCK_SECONDS)
    expect(
      partialRoster.roster.seconds - partialRequired.required.seconds,
      'the SAME 259,200 s for a man employed twelve days: the block is six days, ' +
        'never a proportion of a month',
    ).toBe(PH_BLOCK_SECONDS)
  })

  it('restricts both quantities to the twelve days a man hired on the 20th was employed', async () => {
    const required = await requiredHours(agent, world.fromThe20thContractId)
    const roster = await rosterHours(agent, world.fromThe20thContractId)

    expect(
      roster.roster.seconds,
      'the 6 h Sunday on the 24th, six PH days at 12 h, the 6 h Sunday on the 31st = 84 h',
    ).toBe(FROM_20TH_ROSTER_SECONDS)
    expect(
      required.required.seconds,
      '84 h − 72 h = 12 h: the two half-shifts, and nothing else is asked of him',
    ).toBe(FROM_20TH_REQUIRED_SECONDS)

    expect(
      required.employed_days,
      'a man hired on the 20th is not short nineteen days’ work — the denominator ' +
        'says so out loud (PRD §5.5.2)',
    ).toBe(EMPLOYED_DAYS_FROM_20TH)
    expect(
      roster.employed_days,
      'and BOTH responses carry it: BR-6a prorates against this denominator, not against 31',
    ).toBe(EMPLOYED_DAYS_FROM_20TH)
  })

  it('takes those twelve days from the contract, not from a segment that runs all month', async () => {
    // The control for the case above. The segment is deliberately wider than the contract,
    // so twelve days can only have come from `employment_contract.effective_from`.
    const { rows } = await ownerPool().query<{ valid_from: string; valid_to: string | null }>(
      `SELECT to_char(valid_from, 'YYYY-MM-DD') AS valid_from,
              to_char(valid_to, 'YYYY-MM-DD') AS valid_to
         FROM pattern_assignment
        WHERE employment_contract_id = $1`,
      [world.fromThe20thContractId],
    )
    expect(rows, 'one open-ended segment, opened on the 1st').toEqual([
      { valid_from: '2026-05-01', valid_to: null },
    ])

    const wholeMonth = await requiredHours(agent, world.wholeMonthContractId)
    const fromThe20th = await requiredHours(agent, world.fromThe20thContractId)

    expect(wholeMonth.employed_days, 'the other man on the same segment span and the same pattern').toBe(
      EMPLOYED_DAYS_WHOLE_MONTH,
    )
    expect(
      fromThe20th.required.seconds,
      'and a different answer, which the identical roster cannot explain',
    ).not.toBe(wholeMonth.required.seconds)
  })

  it('names every public holiday in the breakdown: nothing required, the whole day rostered', async () => {
    const required = await requiredHours(agent, world.wholeMonthContractId)
    const holidays = required.breakdown.filter((entry) => entry.day_kind === 'public_holiday')

    expect(
      holidays.map((entry) => entry.date),
      'all six days of the block are traced by date — R-7 renders this through <WhyThisNumber>',
    ).toEqual([...MAY_PH_BLOCK])

    for (const entry of holidays) {
      expect(entry.required_seconds, `${entry.date} demands nothing of the employee`).toBe(0)
      expect(
        entry.roster_seconds,
        `${entry.date} still cost the pattern its 12 h — that is what BR-6a prorates against`,
      ).toBe(PH_DAY_SECONDS)
      expect(entry.source, `${entry.date} came from the covering segment, not from an override`).toBe(
        'segment',
      )
      expect(entry.pattern_code, `${entry.date} names the pattern it was read from`).toBe('A1')
    }

    // The contrast that gives the line above its meaning. A rest day is zero in BOTH; a PH
    // day is zero in one and 43,200 in the other. An implementation that skipped public
    // holidays in both walks would make these two entries identical.
    const rest = required.breakdown.find((entry) => entry.date === A_REST_DAY)
    expect(rest?.day_kind, `${A_REST_DAY} is rest in A1's May`).toBe('rest')
    expect(rest?.required_seconds, 'a rest day demands nothing either').toBe(0)
    expect(
      rest?.roster_seconds,
      'a rest day is 0 in BOTH quantities — the pattern demanded nothing of it either',
    ).toBe(0)

    const boundary = required.breakdown.find((entry) => entry.date === THE_BOUNDARY_SUNDAY)
    expect(boundary?.day_kind, 'the handover Sunday is a work day, half a shift long').toBe('work')
    expect(boundary?.required_seconds, 'the half shift is owed in full').toBe(
      BOUNDARY_SUNDAY_SECONDS,
    )
    expect(
      boundary?.roster_seconds,
      'a work day contributes the same to both — only a holiday parts them',
    ).toBe(BOUNDARY_SUNDAY_SECONDS)
  })

  it('carries one breakdown entry per EMPLOYED date and no more', async () => {
    const wholeMonthRequired = await requiredHours(agent, world.wholeMonthContractId)
    const wholeMonthRoster = await rosterHours(agent, world.wholeMonthContractId)

    expect(
      wholeMonthRequired.breakdown.map((entry) => entry.date),
      'thirty-one days, in order, for the contract that was live all month',
    ).toEqual(datesOf(MAY))
    expect(
      wholeMonthRoster.breakdown.length,
      'both projections trace the same month over the same days',
    ).toBe(EMPLOYED_DAYS_WHOLE_MONTH)

    const partialRequired = await requiredHours(agent, world.fromThe20thContractId)
    const partialRoster = await rosterHours(agent, world.fromThe20thContractId)
    const fromThe20th = datesOf(MAY).filter((date) => date >= HIRED_ON_THE_20TH)

    expect(
      partialRequired.breakdown.map((entry) => entry.date),
      'the 20th to the 31st — the nineteen days before he was hired are not rows of zero, ' +
        'they are not rows at all',
    ).toEqual(fromThe20th)
    expect(
      partialRoster.breakdown.map((entry) => entry.date),
      'and roster_hours traces the same twelve dates, or the two screens disagree on the month',
    ).toEqual(fromThe20th)
    expect(
      partialRequired.breakdown.length,
      'and the JSON stays inside 0201’s 31-entry bound whatever the month',
    ).toBe(EMPLOYED_DAYS_FROM_20TH)
  })

  it('adds the breakdown up to the number it is the trace of', async () => {
    // A breakdown that does not sum to the total is a screen explaining a different number
    // from the one it is showing.
    for (const contractId of [world.wholeMonthContractId, world.fromThe20thContractId]) {
      const required = await requiredHours(agent, contractId)
      const roster = await rosterHours(agent, contractId)

      expect(
        sumRequired(required.breakdown),
        `${contractId}: المطلوب is the sum of its own trace`,
      ).toBe(required.required.seconds)
      expect(
        sumRoster(roster.breakdown),
        `${contractId}: roster_hours is the sum of its own trace`,
      ).toBe(roster.roster.seconds)
      expect(
        sumRoster(required.breakdown) - sumRequired(required.breakdown),
        `${contractId}: and the gap inside one breakdown is the holiday block itself`,
      ).toBe(PH_BLOCK_SECONDS)
    }
  })
})

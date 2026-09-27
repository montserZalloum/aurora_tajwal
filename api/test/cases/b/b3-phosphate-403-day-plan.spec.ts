import type { GenerateSummary } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  PHOSPHATE,
  PHOSPHATE_ANCHOR,
  PHOSPHATE_BOUNDARY_DAY,
  PHOSPHATE_FIXTURE_SHA256,
  PLAN_FROM,
  PLAN_TO,
  isoWeekday,
  phosphateFixtureSha256,
  seedCycleFixture,
  type CycleFixture,
  type PhosphatePattern,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * **Case B3** — «Phosphate yearly roster (403 days): A/B crews 7-on/7-off 12h mirrored;
 * **every 6h day = a block-boundary Sunday**; fixed-morning A1/B1 all ~58 boundary
 * Sundays; flipping A3/A4/B3/B4 alternate cycles; fixed-evening A2/B2 never; المطلوب
 * varies per pattern per month (A1: 168–204)» ⇒ *the س6 transition-day mechanics, fully
 * decoded* (`docs/requirements.md` §10 line 483, Group B row B3; source: Phosphate Roster).
 *
 * `gate.md` §2, row `api/test/cases/b/b3-phosphate-403-day-plan.spec.ts`, verbatim:
 *
 *   > regenerating the Phosphate cycle for 2026-01-01 → 2027-02-07 equals the fixture
 *   > **cell for cell** for A1, A2, A3, A4, B1, B2, B3, B4; A1's monthly المطلوب for 2026
 *   > is exactly `168, 168, 198, 192, 198, 168, 168, 186, 192, 204, 174, 168` (Jan → Dec);
 *   > six-hour Sundays across the 403 days: A1 **58/58**, B1 **58/58**, A2 **0/58**,
 *   > B2 **0/58**, A3 30, A4 28, B3 29, B4 29; every 6-hour day is a Sunday; B1 = 204 in
 *   > Jan/Jul/Dec and 168 in Apr/Sep/Oct
 *
 * **The corpus failure this is about.** This module ended the previous vendor's
 * engagement, and the PRD is precise about how (`docs/PRD.md` §5.2, R1; requirements.md
 * FR-ROS-3b): *not* the six-hour days, but storing المطلوب as a number when a single
 * Phosphate pattern ranges **168–204 across one year**. One field, one month, and every
 * month after it wrong. The twelve numbers below are the whole of that argument written
 * out — a system that holds "the employee's required hours" cannot produce them, and a
 * system that derives them from the plan produces them without being told.
 *
 * So this file asks the generator for a year and a bit — 403 days, three cycles, eight
 * crew offsets — and compares all 3,224 cells with the workbook. Not the totals: the
 * cells. Totals agree for many reasons and only one of them is that the plan is right —
 * A1 and A2 both come to 2,436 hours over the range and disagree on 58 days, one for every
 * Sunday in it.
 *
 * The four claims, in the order they are asserted:
 *
 *   **The fixture is the one that was extracted.** Asserted FIRST and on its own, because
 *   the workbook is a customer file and is never committed (CONVENTIONS §7), so this JSON
 *   is the only copy of the golden numbers in the repository — and a golden number that
 *   can be edited to match an implementation is not a golden number.
 *
 *   **Cell for cell.** Every one of 403 days for every one of eight patterns, with the
 *   first disagreement named by date and by both values. A diff of 3,224 cells that says
 *   only «not equal» is unusable, and the floor under the walk says how many cells it
 *   actually reached: without it, a generator that produced nothing passes by comparing
 *   nothing.
 *
 *   **The monthly table.** A1 = 168, 168, 198, 192, 198, 168, 168, 186, 192, 204, 174,
 *   168; B1 = 204 in January, July and December against 168 in April, September and
 *   October. The same code, the same cycle, twelve different answers.
 *
 *   **Every six-hour day is a Sunday.** A1 takes a half-shift on all 58 Sundays of the
 *   range and A2 on none of them, and that is not a coincidence of the data: the cycle
 *   declares `boundary_day = 7` (PD-59) and the schema validates it against the anchor
 *   and against the segment lengths. This spec asserts the declaration is kept.
 *
 * The mechanism, from the corpus's own first fortnight, because it is what makes the two
 * crews «مرآة» rather than two hand-typed tables. A1 rests 1–3 January (the tail of a
 * block that began 2025-12-28, outside every range anybody asks for), works 6 h on Sunday
 * the 4th, 12 h from the 5th to the 10th, 6 h on Sunday the 11th, then rests — one morning
 * block of `6 + 6×12 + 6 = 84 h` over 8 calendar days (spec §2.1). B1 is the same cycle
 * read seven days later: it works the 1st to the 3rd, hands over at noon on the SAME
 * Sunday the 4th for its own 6 h, and takes the 11th back. One crew arriving, one leaving,
 * one Sunday. A2 on the evening shift hands over at 18:00, which is its window's own edge,
 * so its 4 January is a whole 12 h and it has no six-hour day in the whole 403.
 *
 * Sibling cases B1, B2, B4, B5, B7, B8 and B9 are AUTHORED patterns transcribed from the
 * workbook rows, so a generator defect fails this file and leaves them green — which is
 * what makes the two failures mean different things.
 *
 * Red until **P2-T04** (shift types, cycles, the generator; `POST /cycles/{id}/generate`).
 * The endpoint answers 404 today and the four generated describes are red on it. The three
 * corpus cases above them are green now and stay green: they are about the fixture, not
 * about the implementation.
 */

// -------------------------------------------------------------- golden numbers

/** The eight patterns of the Roster sheet — three cycles at eight crew offsets. */
const PATTERN_CODES = ['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4'] as const

/** Dated columns of the Roster sheet: 2026-01-01 → 2027-02-07 inclusive. */
const DAY_COUNT = 403

/** Sundays in that range. «58/58» is a ratio against this number. */
const SUNDAY_COUNT = 58

/** 8 patterns × 403 days. The floor the cell-for-cell walk must actually reach. */
const CELL_COUNT = 3224

/** ISO weekday of every Phosphate block boundary, and of every six-hour day in the corpus. */
const SUNDAY = 7

const HOUR_SECONDS = 3600

/** The half-shift a 06:00–18:00 morning handed over at 12:00 leaves behind (spec §2.1). */
const SIX_HOURS = 6 * HOUR_SECONDS

/**
 * `gate.md` §2 — A1's monthly المطلوب for 2026, January → December, in hours.
 *
 * This is the list PRD §5.2 calls the anti-regression rule: one pattern, one year, twelve
 * answers. It is transcribed here from the gate row and checked against the fixture below.
 */
const A1_MONTHLY_HOURS_2026 = [168, 168, 198, 192, 198, 168, 168, 186, 192, 204, 174, 168]

/**
 * The SAME twelve numbers as `docs/requirements.md` line 132 (FR-ROS-3b) writes them —
 * grouped by value rather than by month: «168 Jan/Feb/Jun/Jul/Dec, 174 Nov, 186 Aug,
 * 192 Apr/Sep, 198 Mar/May, 204 Oct».
 *
 * Two independent readings of one workbook, transcribed in two different shapes. Where
 * they agree, a typo in either is caught; where they disagree, the corpus is ambiguous and
 * somebody has to go back to the file. They are asserted against each other below.
 */
const A1_MONTHS_BY_VALUE: ReadonlyArray<{ hours: number; months: readonly number[] }> = [
  { hours: 168, months: [1, 2, 6, 7, 12] },
  { hours: 174, months: [11] },
  { hours: 186, months: [8] },
  { hours: 192, months: [4, 9] },
  { hours: 198, months: [3, 5] },
  { hours: 204, months: [10] },
]

/** `gate.md` §2 — six-hour days across the 403 days, per pattern. */
const SIX_HOUR_DAY_COUNTS: ReadonlyArray<readonly [code: string, days: number]> = [
  ['A1', 58],
  ['B1', 58],
  ['A2', 0],
  ['B2', 0],
  ['A3', 30],
  ['A4', 28],
  ['B3', 29],
  ['B4', 29],
]

/** 58 + 58 + 0 + 0 + 30 + 28 + 29 + 29. The floor under the Sunday scan. */
const SIX_HOUR_DAYS_TOTAL = 232

/** `gate.md` §2 — B1 = 204 in Jan/Jul/Dec and 168 in Apr/Sep/Oct. */
const B1_NAMED_MONTHS: ReadonlyArray<readonly [period: string, hours: number]> = [
  ['2026-01', 204],
  ['2026-07', 204],
  ['2026-12', 204],
  ['2026-04', 168],
  ['2026-09', 168],
  ['2026-10', 168],
]

/** 2026-01 … 2026-12. The year the monthly table is stated for. */
const MONTHS_2026 = Array.from(
  { length: 12 },
  (_, index) => `2026-${String(index + 1).padStart(2, '0')}`,
)

/** Months of the whole generated range: 2026-01 through 2027-02. */
const MONTHS_IN_RANGE = 14

/**
 * The three cycles and the eight offsets, as `seedCycleFixture()` builds them and as the
 * fixture module's header states them: A and B are ONE cycle read half a rotation apart.
 */
const CREWS = [
  { cycle: 'fixedMorningId', offsets: [0, 7], codes: ['A1', 'B1'] },
  { cycle: 'fixedEveningId', offsets: [0, 7], codes: ['A2', 'B2'] },
  { cycle: 'flippingId', offsets: [0, 7, 14, 21], codes: ['A3', 'B4', 'A4', 'B3'] },
] as const satisfies ReadonlyArray<{
  cycle: keyof CycleFixture
  offsets: readonly number[]
  codes: readonly string[]
}>

// ------------------------------------------------------------------- the walk

type GeneratedPattern = GenerateSummary['patterns'][number]

type Plan = {
  /** `code` → the per-month summary the endpoint answered with (R-2's dialog reads it). */
  summaries: Map<string, GeneratedPattern>
  /** `code` → `date` → the seconds the generator wrote. Empty where it wrote nothing. */
  days: Map<string, Map<string, number>>
  /** Every `pattern_day` row the three generations left behind, across all eight patterns. */
  rowCount: number
}

type Mismatch = {
  code: string
  date: string
  corpus_seconds: number
  /** `null` when the generator wrote no row for that date at all. */
  generated_seconds: number | null
}

function corpusPattern(code: string): PhosphatePattern {
  const pattern = PHOSPHATE.patterns[code]
  if (!pattern) throw new Error(`the corpus fixture holds no pattern ${code}`)
  return pattern
}

/**
 * The first day on which a generated vector disagrees with the corpus, or `null`.
 *
 * It walks the corpus's OWN date list rather than the generated one, so a day the
 * generator never produced is a mismatch and not a cell quietly skipped — which is the
 * shape the failure takes when a range is off by the three days of January the anchor is
 * supposed to reach back for.
 */
function firstMismatch(
  code: string,
  corpus: readonly number[],
  generated: ReadonlyMap<string, number>,
): Mismatch | null {
  for (const [index, date] of PHOSPHATE.dates.entries()) {
    const expected = corpus[index]
    if (expected === undefined) {
      throw new Error(`the corpus fixture holds no cell for ${code} on ${date}`)
    }
    const actual = generated.get(date)
    if (actual !== expected) {
      return { code, date, corpus_seconds: expected, generated_seconds: actual ?? null }
    }
  }
  return null
}

/** A mismatch as one line naming the date and both numbers, or `null` when there is none. */
function describeMismatch(mismatch: Mismatch | null): string | null {
  if (mismatch === null) return null
  const wrote =
    mismatch.generated_seconds === null
      ? 'no row at all'
      : `${mismatch.generated_seconds} s`
  return `${mismatch.code} on ${mismatch.date}: the corpus says ${mismatch.corpus_seconds} s, the generator wrote ${wrote}`
}

/** The dates a generated vector holds as a half-shift, in date order. */
function sixHourDaysOf(generated: ReadonlyMap<string, number>): string[] {
  return PHOSPHATE.dates.filter((date) => generated.get(date) === SIX_HOURS)
}

/** Σ of a generated vector inside one `yyyy-MM`. */
function monthSeconds(generated: ReadonlyMap<string, number>, period: string): number {
  let total = 0
  for (const [date, seconds] of generated) {
    if (date.startsWith(`${period}-`)) total += seconds
  }
  return total
}

function daysOf(plan: Plan, code: string): ReadonlyMap<string, number> {
  const days = plan.days.get(code)
  if (!days) throw new Error(`the generator answered with no pattern ${code}`)
  return days
}

function summaryOf(plan: Plan, code: string): GeneratedPattern {
  const summary = plan.summaries.get(code)
  if (!summary) throw new Error(`the generator answered with no summary for ${code}`)
  return summary
}

/**
 * Generates the whole plan — three cycles, eight offsets, 2026-01-01 → 2027-02-07 — and
 * reads back what landed in `pattern_day`.
 *
 * The generation goes over HTTP because that is the surface the gate row names and the
 * surface R-2 drives. The COMPARISON reads the rows directly: the generator's output is
 * `pattern_day` (spec §2.1 emits it), and putting a list endpoint's paging default between
 * the corpus and 3,224 cells would let a truncated page read as a shorter year.
 *
 * `asStaff()` holds every permission on purpose. Nothing here is about authorisation —
 * `authz/matrix*.spec.ts` owns that — and a 403 must never be able to masquerade as a
 * generator defect.
 */
async function generatePlan(app: TestApp, cycles: CycleFixture): Promise<Plan> {
  const { agent } = await app.asStaff()
  const summaries = new Map<string, GeneratedPattern>()
  const days = new Map<string, Map<string, number>>()
  const patternIds: string[] = []

  for (const crew of CREWS) {
    const response = await agent.post(`/api/cycles/${cycles[crew.cycle]}/generate`).send({
      from: PLAN_FROM,
      to: PLAN_TO,
      period_kind: 'yearly_plan',
      crew_offsets: [...crew.offsets],
      pattern_codes: [...crew.codes],
    })

    // 200 or 201 — which of the two an action endpoint answers with belongs to
    // `gates/p2/generate-idempotent.spec.ts`, not to B3. What B3 needs is that the
    // generation happened at all; today this is a 404 and every case below is red on it.
    expect(response.status, response.text).toBeLessThan(300)

    const summary = response.body as GenerateSummary
    expect(
      summary.patterns?.length,
      `${crew.cycle} must answer with one pattern per crew offset — A and B are the same ` +
        'cycle read at different offsets, not two cycles',
    ).toBe(crew.offsets.length)

    for (const [index, code] of crew.codes.entries()) {
      const pattern = summary.patterns.find((row) => row.code === code)
      expect(pattern, `the generation must answer with pattern ${code}`).toBeDefined()
      if (!pattern) continue
      expect(
        pattern.crew_offset,
        `${code} is ${crew.cycle} read at offset ${crew.offsets[index]} — the offset is on ` +
          'the row because a pattern that cannot say which crew it is cannot be regenerated',
      ).toBe(crew.offsets[index])
      summaries.set(code, pattern)
      days.set(code, new Map<string, number>())
      patternIds.push(pattern.roster_pattern_id)
    }
  }

  const { rows } = await ownerPool().query<{ code: string; date: string; seconds: number }>(
    `SELECT p.code, to_char(d.date, 'YYYY-MM-DD') AS date, d.seconds
       FROM pattern_day d
       JOIN roster_pattern p ON p.id = d.roster_pattern_id
      WHERE d.roster_pattern_id = ANY($1::text[])
      ORDER BY p.code, d.date`,
    [patternIds],
  )

  for (const row of rows) {
    days.get(row.code)?.set(row.date, row.seconds)
  }

  return { summaries, days, rowCount: rows.length }
}

// ------------------------------------------------------------------ the corpus

describe('B3 · the committed corpus', () => {
  it('is the file that was extracted from the workbook, unmodified', () => {
    // FIRST, and on its own. Every number in this file is read from this JSON, so a JSON
    // that can drift is a suite that certifies whatever it was last edited to say.
    expect(
      phosphateFixtureSha256(),
      'the Roster fixture has been edited since it was extracted — the workbook is never ' +
        'committed (CONVENTIONS §7), so this file is the only copy of the golden numbers ' +
        'in the repository. Regenerate it with extract_roster.py and move the constant ' +
        'deliberately, or not at all',
    ).toBe(PHOSPHATE_FIXTURE_SHA256)

    expect(
      PHOSPHATE.source.workbook_sha256,
      'the uncommitted workbook is identified only by this digest — without it nothing ' +
        'says WHICH file these numbers came from',
    ).toMatch(/^[0-9a-f]{64}$/)

    expect(PHOSPHATE.dates, 'the corpus range is 403 dated columns').toHaveLength(DAY_COUNT)
    expect(PHOSPHATE.dates[0], 'the first dated column').toBe(PLAN_FROM)
    expect(PHOSPHATE.dates.at(-1), 'the last dated column').toBe(PLAN_TO)
    expect(PHOSPHATE.range.days).toBe(DAY_COUNT)
    expect(
      PHOSPHATE.range.sundays,
      '«58/58» is a ratio against the Sundays of the range, not a bare count',
    ).toBe(SUNDAY_COUNT)

    expect(
      Object.keys(PHOSPHATE.patterns).toSorted(),
      'eight patterns: three cycles at eight crew offsets',
    ).toEqual([...PATTERN_CODES])

    for (const code of PATTERN_CODES) {
      const pattern = corpusPattern(code)
      expect(pattern.seconds, `${code} carries one cell per dated column`).toHaveLength(DAY_COUNT)
      expect(
        pattern.six_hour_days.length,
        `${code}'s six-hour day list and its count are two statements of one fact`,
      ).toBe(pattern.six_hour_day_count)
    }
  })

  it('says what gate.md says — the numbers in this file are transcriptions, not opinions', () => {
    // The golden numbers are hard-coded above so a reader can see them; this case is what
    // stops a typo in the transcription from becoming the standard the generator is held
    // to. If the fixture is ever re-extracted and a number moves, this fails here — at the
    // transcription — instead of failing as "the generator is wrong".
    expect(
      corpusPattern('A1').monthly_hours_2026,
      'A1 across 2026 is the anti-regression rule of FR-ROS-3b: one pattern, one year, ' +
        'twelve answers. This is the list the previous vendor stored as one number',
    ).toEqual(A1_MONTHLY_HOURS_2026)

    // The same twelve, from requirements.md line 132, grouped by value instead of month.
    const expanded = MONTHS_2026.map((_, index) => {
      const month = index + 1
      const entry = A1_MONTHS_BY_VALUE.find((row) => row.months.includes(month))
      return entry?.hours ?? 0
    })
    expect(
      expanded,
      'FR-ROS-3b and gate.md are two readings of one workbook; where they disagree the ' +
        'corpus is ambiguous and somebody has to open the file again',
    ).toEqual(A1_MONTHLY_HOURS_2026)

    for (const [code, count] of SIX_HOUR_DAY_COUNTS) {
      expect(
        corpusPattern(code).six_hour_day_count,
        `the gate row claims ${count} six-hour days for ${code}`,
      ).toBe(count)
    }
    expect(
      SIX_HOUR_DAY_COUNTS.reduce((sum, [, count]) => sum + count, 0),
      'the floor under the Sunday scan is the sum of the eight counts',
    ).toBe(SIX_HOUR_DAYS_TOTAL)

    const b1 = corpusPattern('B1').monthly_hours_2026
    for (const [period, hours] of B1_NAMED_MONTHS) {
      const index = MONTHS_2026.indexOf(period)
      expect(b1[index], `the gate row claims B1 = ${hours} h in ${period}`).toBe(hours)
    }
  })

  it('has a comparator that names the day it found, and a scan that sees a stray Monday', () => {
    // ANTI-TAUTOLOGY. Both detectors below are fed a real violation, because a walk that
    // reports nothing is indistinguishable from a walk that looks at nothing — and the two
    // failures the corpus can actually produce are "one day is wrong" and "the days are
    // not there".
    const corpus = corpusPattern('A1').seconds
    const generated = new Map<string, number>(
      PHOSPHATE.dates.map((date, index) => [date, corpus[index] ?? -1]),
    )

    expect(
      describeMismatch(firstMismatch('A1', corpus, generated)),
      'fed the corpus back to itself the comparator must find nothing',
    ).toBeNull()

    // Sunday 2026-01-04 is A1's first half-shift: the crew arrives at noon for 6 h. A
    // generator that ignored `handover_moment` would write a whole 12-hour day here, which
    // is the single most likely way for this plan to be wrong.
    const firstBoundary = corpusPattern('A1').six_hour_days[0]
    expect(firstBoundary, 'A1 has six-hour days').toBe('2026-01-04')
    generated.set('2026-01-04', 12 * HOUR_SECONDS)
    expect(
      describeMismatch(firstMismatch('A1', corpus, generated)),
      'a wrong cell must come back with its date and both values — a 3,224-cell diff that ' +
        'says only «not equal» is unusable',
    ).toBe('A1 on 2026-01-04: the corpus says 21600 s, the generator wrote 43200 s')

    generated.delete('2026-01-04')
    expect(
      describeMismatch(firstMismatch('A1', corpus, generated)),
      'a day the generator never wrote is a mismatch, not a cell skipped in silence',
    ).toBe('A1 on 2026-01-04: the corpus says 21600 s, the generator wrote no row at all')

    // And the Sunday scan, fed a half-shift that drifted one day: 2026-01-05 is a Monday.
    expect(isoWeekday('2026-01-05'), '5 January 2026 is a Monday').toBe(1)
    const drifted = new Map(generated)
    drifted.set('2026-01-04', 0)
    drifted.set('2026-01-05', SIX_HOURS)
    expect(
      sixHourDaysOf(drifted).filter((date) => isoWeekday(date) !== SUNDAY),
      'a six-hour day off its block boundary must be caught by weekday, because every ' +
        'monthly total in the year can still be right while it is there',
    ).toEqual(['2026-01-05'])
  })
})

// -------------------------------------------------------- the regenerated plan

describe('B3 · the 403-day plan, regenerated from the cycle', () => {
  let app: TestApp
  let cycles: CycleFixture

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    // Per TEST, not per file: `setup.ts` truncates in a `beforeEach`, so the three cycles
    // and their six shift types are rebuilt for every case. The Nest app holds no rows and
    // survives. Each case regenerates the plan itself rather than sharing one from a hook,
    // so a 404 on `POST /cycles/{id}/generate` is reported against the case that needed it.
    cycles = await seedCycleFixture()
  })

  it('equals the corpus cell for cell — all 3,224 of them', async () => {
    const plan = await generatePlan(app, cycles)

    let compared = 0
    for (const code of PATTERN_CODES) {
      const generated = daysOf(plan, code)
      const corpus = corpusPattern(code).seconds
      expect(
        describeMismatch(firstMismatch(code, corpus, generated)),
        `${code} regenerated from its cycle must equal the Roster sheet on every one of ` +
          'the 403 days — the totals agree for many reasons and only one of them is that ' +
          'the plan is right',
      ).toBeNull()
      compared += PHOSPHATE.dates.length
    }

    // THE FLOOR. Without it a generator that produced nothing passes by comparing nothing:
    // eight empty maps, eight walks that never disagree with anybody.
    expect(
      compared,
      'the walk must have reached 8 patterns × 403 days; a smaller number means whole ' +
        'patterns or whole days went uncompared',
    ).toBe(CELL_COUNT)

    expect(
      plan.rowCount,
      'and the generator must have written exactly those 3,224 rows and no others — a day ' +
        'outside 2026-01-01 → 2027-02-07 is a plan longer than the one that was asked for',
    ).toBe(CELL_COUNT)
  })

  it('gives A1 twelve different المطلوب across 2026: 168 168 198 192 198 168 168 186 192 204 174 168', async () => {
    const plan = await generatePlan(app, cycles)
    const summary = summaryOf(plan, 'A1')

    expect(
      summary.months,
      'the summary covers every month of the generated range — fourteen are spanned by ' +
        '2026-01-01 → 2027-02-07',
    ).toHaveLength(MONTHS_IN_RANGE)
    expect(
      summary.months.map((month) => month.period).slice(0, MONTHS_2026.length),
      'and it lists them in ascending order, 2026-01 first',
    ).toEqual(MONTHS_2026)

    const fromSummary = summary.months
      .filter((month) => month.period.startsWith('2026-'))
      .map((month) => month.required_seconds)
    expect(
      fromSummary,
      'this is the list that ended the previous vendor: one pattern, one year, twelve ' +
        'answers. A system holding «the employee’s required hours» as a field cannot ' +
        'produce it, and one deriving it from the plan produces it without being told',
    ).toEqual(A1_MONTHLY_HOURS_2026.map((hours) => hours * HOUR_SECONDS))

    // The same twelve summed from the rows the generation actually wrote. R-2's dialog
    // shows the summary and nobody reads the 403 rows afterwards, so a summary that
    // disagrees with its own rows is the one defect the cell-for-cell walk cannot see.
    const fromRows = MONTHS_2026.map((period) => monthSeconds(daysOf(plan, 'A1'), period))
    expect(
      fromRows,
      'the per-month summary must be an account of the rows that were written, not a ' +
        'second computation that happens to sit beside them',
    ).toEqual(A1_MONTHLY_HOURS_2026.map((hours) => hours * HOUR_SECONDS))
  })

  it('gives B1 204 h in January, July and December and 168 h in April, September and October', async () => {
    const plan = await generatePlan(app, cycles)
    const months = new Map<string, number>(
      summaryOf(plan, 'B1').months.map((month) => [month.period, month.required_seconds]),
    )

    for (const [period, hours] of B1_NAMED_MONTHS) {
      expect(
        months.get(period),
        `B1 demands ${hours} h in ${period}. B1 is A1's own cycle read seven days later, ` +
          'and it disagrees with A1 in ten of the twelve months — «مرآة» is a phase, not a ' +
          'copy, and a pattern code is not a key (BR-14)',
      ).toBe(hours * HOUR_SECONDS)
    }
  })

  it('takes a half-shift on 58 Sundays for A1 and B1, on none for A2 and B2, and 30/28/29/29 for the flipping crews', async () => {
    const plan = await generatePlan(app, cycles)

    for (const [code, count] of SIX_HOUR_DAY_COUNTS) {
      expect(
        sixHourDaysOf(daysOf(plan, code)).length,
        `${code} has ${count} six-hour days across the 403. The 6-hour day is generated ` +
          'from `handover_moment` — 06:00–18:00 @ 12:00 splits 6 + 6, 18:00–06:00 @ 18:00 ' +
          'is on its window edge and transfers whole — never from a «6h» flag on a pattern',
      ).toBe(count)
    }

    expect(
      sixHourDaysOf(daysOf(plan, 'A1')).length,
      'A1 and B1 take a half-shift on EVERY Sunday of the range: that is what «58/58» says',
    ).toBe(SUNDAY_COUNT)
    expect(sixHourDaysOf(daysOf(plan, 'B1')).length, 'B1 likewise, 58 of 58').toBe(SUNDAY_COUNT)
  })

  it('puts every six-hour day on a Sunday, because the cycle declares that weekday', async () => {
    // The declaration first: without it "every six-hour day is a Sunday" is an observation
    // about 232 rows, and observations about rows survive a generator that walks the week
    // instead of the block. PD-59 makes it a property of the schema — `boundary_day` is
    // CHECKed against the anchor's ISO weekday and against the segment lengths.
    const { rows: declared } = await ownerPool().query<{
      code: string
      boundary_day: number | null
      anchor_date: string
    }>(
      `SELECT code, boundary_day, to_char(anchor_date, 'YYYY-MM-DD') AS anchor_date
         FROM cycle_definition
        WHERE id = ANY($1::text[])
        ORDER BY code`,
      [[cycles.fixedMorningId, cycles.fixedEveningId, cycles.flippingId]],
    )
    expect(declared, 'the Phosphate plan is three cycles').toHaveLength(CREWS.length)
    for (const cycle of declared) {
      expect(
        cycle.boundary_day,
        `${cycle.code} claims its blocks turn over on Sunday (PD-59). A cycle whose ` +
          'segments were 7 and 6 days long would put half-shifts on a different weekday ' +
          'every fortnight while every total still looked plausible',
      ).toBe(PHOSPHATE_BOUNDARY_DAY)
      expect(
        cycle.anchor_date,
        `${cycle.code} is anchored on the first Sunday of the range (PD-58) — 1–3 January ` +
          'are the tail of a block that began 2025-12-28, and the generator gets them right ' +
          'only because the phase is anchored outside the range it was asked for',
      ).toBe(PHOSPHATE_ANCHOR)
    }

    const plan = await generatePlan(app, cycles)

    const strays: string[] = []
    let sixHourDays = 0
    for (const code of PATTERN_CODES) {
      for (const date of sixHourDaysOf(daysOf(plan, code))) {
        sixHourDays += 1
        if (isoWeekday(date) !== SUNDAY) strays.push(`${code} ${date}`)
      }
    }

    // THE FLOOR under the scan: 232 half-shifts were looked at. A plan with no six-hour
    // day at all has no stray Monday in it either.
    expect(
      sixHourDays,
      'the scan must have examined every half-shift the eight patterns hold — 58 + 58 + ' +
        '0 + 0 + 30 + 28 + 29 + 29',
    ).toBe(SIX_HOUR_DAYS_TOTAL)

    expect(
      strays,
      'a six-hour day off its block boundary is the defect that hides: the month still ' +
        'totals correctly, the pattern still looks like 7-on/7-off, and one crew is paid ' +
        'for a shift the other one worked',
    ).toEqual([])
  })
})

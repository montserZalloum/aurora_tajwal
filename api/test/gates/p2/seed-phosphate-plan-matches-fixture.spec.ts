import { beforeEach, describe, expect, it } from 'vitest'
import { seedThrough } from '../../../db/seed/index.js'
import { siteId } from '../../../db/seed/p1/keys.js'
import {
  PHOSPHATE,
  PHOSPHATE_ANCHOR,
  PHOSPHATE_BOUNDARY_DAY,
  PHOSPHATE_FIXTURE_SHA256,
  PLAN_FROM,
  PLAN_TO,
  type PhosphatePattern,
  dateOf,
  daysInMonth,
  phosphateFixtureSha256,
  phosphateSecondsOn,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-2 exit gate, `gate.md` §2 — `api/test/gates/p2/seed-phosphate-plan-matches-fixture.spec.ts`,
 * «the seeded Phosphate yearly plan equals the fixture cell for cell».
 *
 * The other two clauses of that gate row — «`pnpm db:seed` twice → identical counts» and
 * «every `unconfirmed` tag present (holidays, س7 windows)» — belong to the sibling file
 * `gates/p2/seed-idempotent.spec.ts`. This one owns the middle clause only.
 *
 * **Why this is not a copy of `cases/b/b3-phosphate-403-day-plan.spec.ts`.** B3 makes the
 * same comparison against a different producer, and both are needed. B3 calls the
 * generator directly and proves THE GENERATOR IS RIGHT. This file runs `pnpm db:seed` and
 * proves THE SEED ASKED IT FOR THE RIGHT THING — the right cycle, the right anchor, the
 * right eight crew offsets, the corrected shift types. A seed that generated a perfectly
 * correct plan from the fixed-evening cycle, or from an anchor one Sunday late, or with
 * B1 at offset 14 instead of 7, passes B3 and fails here. That distinction is not
 * academic: the seeded database is what the client clicks through on R-4 and what phase
 * 5's parallel run computes its money against, and neither of those ever calls the
 * generator.
 *
 * **Red until P2-T11.** `seedAll()` today loads phases 0 and 1 only, so the first thing
 * this file asks it for — eight `yearly_plan` rows — comes back empty and the red reads
 * «the seed built no Phosphate yearly plan». P2-T11 owes `api/db/seed/rostering.ts` AND
 * its wiring into `seedAll()` (`api/db/seed/index.ts`, after the phase-1 load — every
 * table it writes points at `site`, `department` or `person`). The wiring is half the
 * task: a rostering load that exists but is never called from `pnpm db:seed` leaves the
 * demo database empty and this spec red, which is the correct outcome and the reason the
 * spec calls `seedAll()` rather than the loader.
 *
 * **The arithmetic this file rests on**, all of it from the corpus fixture:
 *
 *     403 days   = 365 (every day of 2026) + 38 (2027-01-01 … 2027-02-07)
 *     3,224 cells = 8 crews × 403 days
 *     12 slices   = the months of 2026, cut from the A1 yearly plan
 *
 * **Seconds, not المطلوب.** Every cell comparison here is on `pattern_day.seconds`. The
 * seed lays `HOLIDAYS_2026` over the generated plan, and PD-66 changes a day's `day_kind`
 * and never its `seconds` — so the corpus's own numbers survive the holiday pass intact,
 * while المطلوب for a month holding an Eid work-day is strictly less than the corpus's
 * month total. Comparing seconds is what «cell for cell» means; comparing المطلوب against
 * the workbook would be comparing two different quantities (PRD-INV-22), and
 * `gates/p2/projection-ph-difference.spec.ts` owns that difference.
 *
 * **One thing this file deliberately does not pin.** Spec §2.1 says a yearly plan and its
 * monthly slices are «both patterns with BR-14 identity». Migration 0200's
 * `roster_pattern_identity_live` index makes identity `(legal_entity, site, department,
 * code, period_start)` — and the yearly plan and the January slice BOTH start on
 * 2026-01-01, so the two cannot carry the same code in the same scope. The insert raises
 * 23505. P2-T04 and P2-T11 have to choose a convention (a distinct slice code, a distinct
 * scope, or a distinct code on the plan); this file does not choose one for them. It finds
 * the slices by `sliced_from_pattern_id` — the one identifier «cut from it» actually names
 * — and asserts their scope, their provenance and their cells, never their code.
 *
 * **Anti-tautology.** This file enumerates 3,224 cells, and a walk that silently visits
 * none of them passes forever. So it carries two floors — 3,224 cells compared and 12
 * slices checked over 365 days — and a positive control that feeds the comparator two
 * real violations: A1's first boundary Sunday turned into a whole day (exactly what a
 * generator blind to the handover moment would write) and B3's last day of the range
 * halved. The control asserts the comparator names both, by date and with both values,
 * and stays silent about the untouched A2 in the same run.
 */

// ------------------------------------------------------------------ golden numbers

/**
 * What each cycle's `shift_sequence` reads as once its shift types are resolved.
 *
 * PD-60: there is no `flipping` flag to read, so a cycle is identified by its sequence
 * and by nothing else — which is also how a seed that built the flipping crews on the
 * fixed cycle is caught.
 */
const CYCLE_SIGNATURES = {
  fixed_morning: 'morning:7 → rest:7',
  fixed_evening: 'evening:7 → rest:7',
  flipping: 'morning:7 → rest:7 → evening:7 → rest:7',
} as const

type CycleKind = keyof typeof CYCLE_SIGNATURES

/**
 * The eight crews, and the three cycles at eight offsets they are (spec §6, PD-61).
 *
 * A and B are not two tables. They are one cycle read half a rotation apart — «مرآة» —
 * which is why both crews take six hours on the SAME Sunday, one arriving and one
 * leaving. The offsets are the corpus's, restated in the p2 fixture module's
 * `seedCycleFixture()` header and in migration 0200's `cycle_definition` comment.
 *
 * `cycle` is typed to `CYCLE_SIGNATURES`'s keys rather than left a string, so a crew
 * filed against a cycle name that does not exist fails `pnpm typecheck` and not a run.
 */
const CREWS: ReadonlyArray<{ code: string; cycle: CycleKind; crewOffset: number }> = [
  { code: 'A1', cycle: 'fixed_morning', crewOffset: 0 },
  { code: 'A2', cycle: 'fixed_evening', crewOffset: 0 },
  { code: 'A3', cycle: 'flipping', crewOffset: 0 },
  { code: 'A4', cycle: 'flipping', crewOffset: 14 },
  { code: 'B1', cycle: 'fixed_morning', crewOffset: 7 },
  { code: 'B2', cycle: 'fixed_evening', crewOffset: 7 },
  { code: 'B3', cycle: 'flipping', crewOffset: 21 },
  { code: 'B4', cycle: 'flipping', crewOffset: 7 },
]

/** Phosphate morning: 06:00–18:00 handed over at 12:00 — strictly inside, so it splits 6 + 6. */
const MORNING_WINDOW = '06:00:00–18:00:00 @ 12:00:00'

/** Phosphate evening: 18:00–06:00 handed over at 18:00 — on the edge, so it transfers whole. */
const EVENING_WINDOW = '18:00:00–06:00:00 @ 18:00:00'

/** `gate.md` §1 quotes these twelve verbatim; they are A1's 2026 months, hours. */
const A1_MONTHLY_HOURS_2026 = [168, 168, 198, 192, 198, 168, 168, 186, 192, 204, 174, 168]

const MONTHS_2026 = Array.from(
  { length: 12 },
  (_, index) => `2026-${String(index + 1).padStart(2, '0')}`,
)

/** The corpus range: 403 dated columns of the `Roster` sheet. */
const PLAN_DAYS = 403

/** The floor: eight crews × 403 days. */
const PLAN_CELLS = 3224

/** The floor: the months of 2026, and every one of its 365 days. */
const SLICE_COUNT = 12
const SLICE_CELLS = 365

/** The corpus's first six-hour day and the cycle's own anchor (PD-58). */
const FIRST_BOUNDARY_SUNDAY = '2026-01-04'

/** The last of the 403 dated columns. */
const LAST_PLANNED_DAY = '2027-02-07'

// ---------------------------------------------------------------- the seeded rows

type SeededPattern = {
  id: string
  code: string
  scope_site_id: string
  scope_department_id: string | null
  period_start: string
  period_end: string
  authored: boolean
  generated_from_cycle_id: string | null
  generator_version: number | null
  crew_offset: number | null
  sliced_from_pattern_id: string | null
  live: boolean
}

type SeededDay = {
  roster_pattern_id: string
  date: string
  day_kind: string
  seconds: number
  shift_type_id: string | null
  boundary_split: boolean
  boundary_role: string | null
}

type SeededCycle = {
  id: string
  code: string
  cycle_length_days: number
  boundary_day: number | null
  anchor_date: string
  shift_sequence: ReadonlyArray<{ shift_type_id: string | null; days: number }>
}

type SeededShiftType = {
  id: string
  code: string
  window_start: string
  window_end: string
  handover_moment: string | null
}

const PATTERN_COLUMNS = `
  p.id, p.code, p.scope_site_id, p.scope_department_id,
  p.period_start::text AS period_start, p.period_end::text AS period_end,
  p.authored, p.generated_from_cycle_id, p.generator_version, p.crew_offset,
  p.sliced_from_pattern_id, (p.retired_at IS NULL) AS live`

/** Every `yearly_plan` pattern in the seeded database — the query is deliberately unfiltered. */
async function yearlyPlans(): Promise<SeededPattern[]> {
  const { rows } = await ownerPool().query<SeededPattern>(
    `SELECT ${PATTERN_COLUMNS}
       FROM roster_pattern p
      WHERE p.period_kind = 'yearly_plan'
      ORDER BY p.code`,
  )
  return rows
}

/**
 * The 2026 monthly slices cut from one yearly plan, found by the link that says so.
 *
 * Found by provenance rather than by (code, scope, period) deliberately. `roster_pattern`'s
 * identity index is `(legal_entity, site, department, code, period_start)` and BOTH the
 * yearly plan and its January slice start on 2026-01-01 — so the two cannot share a code,
 * and this file does not pin the naming convention that resolves it (see the header).
 * `sliced_from_pattern_id` is the one identifier spec §2.1's «cut from it» actually names.
 */
async function monthlySlices(plan: SeededPattern): Promise<SeededPattern[]> {
  const { rows } = await ownerPool().query<SeededPattern>(
    `SELECT ${PATTERN_COLUMNS}
       FROM roster_pattern p
      WHERE p.period_kind = 'monthly_slice'
        AND p.sliced_from_pattern_id = $1
        AND p.period_start >= DATE '2026-01-01'
        AND p.period_start < DATE '2027-01-01'
      ORDER BY p.period_start`,
    [plan.id],
  )
  return rows
}

/** The `pattern_day` rows of the given patterns, in date order, grouped by pattern. */
async function patternDays(ids: readonly string[]): Promise<Map<string, SeededDay[]>> {
  const { rows } = await ownerPool().query<SeededDay>(
    `SELECT d.roster_pattern_id, d.date::text AS date, d.day_kind, d.seconds,
            d.shift_type_id, d.boundary_split, d.boundary_role
       FROM pattern_day d
      WHERE d.roster_pattern_id = ANY($1::text[])
      ORDER BY d.roster_pattern_id, d.date`,
    [[...ids]],
  )
  const byPattern = new Map<string, SeededDay[]>()
  for (const row of rows) {
    const days = byPattern.get(row.roster_pattern_id)
    if (days === undefined) byPattern.set(row.roster_pattern_id, [row])
    else days.push(row)
  }
  return byPattern
}

/** The cycles the seeded plans point back at. */
async function cyclesOf(plans: readonly SeededPattern[]): Promise<SeededCycle[]> {
  const ids = [...new Set(plans.flatMap((plan) => plan.generated_from_cycle_id ?? []))]
  const { rows } = await ownerPool().query<SeededCycle>(
    `SELECT c.id, c.code, c.cycle_length_days, c.boundary_day,
            c.anchor_date::text AS anchor_date, c.shift_sequence
       FROM cycle_definition c
      WHERE c.id = ANY($1::text[])
      ORDER BY c.code`,
    [ids],
  )
  return rows
}

async function shiftTypesById(): Promise<Map<string, SeededShiftType>> {
  const { rows } = await ownerPool().query<SeededShiftType>(
    `SELECT s.id, s.code, s.window_start::text AS window_start, s.window_end::text AS window_end,
            s.handover_moment::text AS handover_moment
       FROM shift_type s`,
  )
  return new Map(rows.map((row) => [row.id, row]))
}

// ------------------------------------------------------------------- the comparison

type Mismatch = { code: string; date: string; seeded: number | null; corpus: number }

type Comparison = { compared: number; mismatch: Mismatch | null }

function corpusPattern(code: string): PhosphatePattern {
  const pattern = PHOSPHATE.patterns[code]
  if (pattern === undefined) throw new Error(`the corpus fixture holds no pattern ${code}`)
  return pattern
}

function planOf(plans: readonly SeededPattern[], code: string): SeededPattern {
  const plan = plans.find((pattern) => pattern.code === code)
  if (plan === undefined) {
    throw new Error(`the seed built no yearly plan for ${code} — P2-T11 owes it (spec §6)`)
  }
  return plan
}

/**
 * Walks all 403 cells of one crew's seeded plan against the corpus and reports the FIRST
 * that differs — the walk continues past it, so `compared` is the honest floor whether or
 * not anything was wrong.
 *
 * A date the seed never wrote is a mismatch with `seeded: null`, not a skipped cell: a
 * plan with a hole in it is exactly the failure a comparison that only looks at the rows
 * present would call green.
 */
function comparePlan(code: string, days: readonly SeededDay[]): Comparison {
  const corpus = corpusPattern(code)
  const seeded = new Map(days.map((day) => [day.date, day]))
  let mismatch: Mismatch | null = null
  let compared = 0
  for (const [index, date] of PHOSPHATE.dates.entries()) {
    const expected = corpus.seconds[index]
    if (expected === undefined) throw new Error(`the corpus fixture has no cell for ${code} ${date}`)
    compared += 1
    const actual = seeded.get(date)?.seconds ?? null
    if (actual !== expected && mismatch === null) {
      mismatch = { code, date, seeded: actual, corpus: expected }
    }
  }
  return { compared, mismatch }
}

function describeMismatch(mismatch: Mismatch): string {
  const seeded = mismatch.seeded === null ? 'no row at all' : `${mismatch.seeded} s`
  return `${mismatch.code} ${mismatch.date}: the seed has ${seeded}, the corpus says ${mismatch.corpus} s`
}

/** Everything a `pattern_day` row says, in one comparable line. */
function dayFingerprint(day: SeededDay): string {
  const role = day.boundary_split ? `split:${day.boundary_role ?? 'no role'}` : 'whole'
  return `${day.day_kind} ${day.seconds}s shift:${day.shift_type_id ?? 'none'} ${role}`
}

function shiftWindow(shift: SeededShiftType): string {
  return `${shift.window_start}–${shift.window_end} @ ${shift.handover_moment ?? 'never'}`
}

/** `morning` / `evening` are the two Phosphate windows; anything else is named as it reads. */
function segmentKind(
  shiftTypeId: string | null,
  shifts: ReadonlyMap<string, SeededShiftType>,
): string {
  if (shiftTypeId === null) return 'rest'
  const shift = shifts.get(shiftTypeId)
  if (shift === undefined) return 'unknown'
  const window = shiftWindow(shift)
  if (window === MORNING_WINDOW) return 'morning'
  if (window === EVENING_WINDOW) return 'evening'
  return window
}

function cycleSignature(cycle: SeededCycle, shifts: ReadonlyMap<string, SeededShiftType>): string {
  return cycle.shift_sequence
    .map((segment) => `${segmentKind(segment.shift_type_id, shifts)}:${segment.days}`)
    .join(' → ')
}

/** Which of the three Phosphate cycles this row is, read from its sequence and nothing else. */
function cycleKindOf(cycle: SeededCycle, shifts: ReadonlyMap<string, SeededShiftType>): string {
  const signature = cycleSignature(cycle, shifts)
  for (const [kind, expected] of Object.entries(CYCLE_SIGNATURES)) {
    if (signature === expected) return kind
  }
  return `an unrecognised cycle [${signature}]`
}

// ------------------------------------------------------------------------- the gate

describe('phase-2 gate · the seeded Phosphate yearly plan equals the fixture cell for cell', () => {
  it('opens on an unmodified fixture — the only copy of these golden numbers in the repository', () => {
    expect(
      phosphateFixtureSha256(),
      'the workbook is a customer file and is never committed (CONVENTIONS §7), so this JSON is ' +
        'the only copy of the golden numbers here — and a golden number that can be edited to ' +
        'match an implementation is not a golden number. Regenerate with extract_roster.py and ' +
        'update PHOSPHATE_FIXTURE_SHA256 deliberately, or not at all',
    ).toBe(PHOSPHATE_FIXTURE_SHA256)

    expect(
      { from: PHOSPHATE.range.from, to: PHOSPHATE.range.to, days: PHOSPHATE.range.days },
      'the corpus range is the 403 dated columns of the Roster sheet, and the seed generates ' +
        'exactly it',
    ).toEqual({ from: PLAN_FROM, to: PLAN_TO, days: PLAN_DAYS })

    expect(
      Object.keys(PHOSPHATE.patterns).toSorted(),
      'eight roster types, one workbook row each',
    ).toEqual(CREWS.map((crew) => crew.code))

    expect(
      PHOSPHATE.dates.filter((date) => date.startsWith('2026')).length,
      'the twelve monthly slices cover 2026 — 365 days of the 403, the other 38 being ' +
        'January and the first week of February 2027',
    ).toBe(SLICE_CELLS)

    expect(
      corpusPattern('A1').monthly_hours_2026,
      "gate.md §1 quotes A1's twelve 2026 figures verbatim; this is where they come from",
    ).toEqual(A1_MONTHLY_HOURS_2026)
  })

  describe('after `pnpm db:seed`', () => {
    beforeEach(async () => {
      // Phase 2 only (P3-FIX-03): `seedAll()` now loads a full generated attendance month, and
      // this file reads no phase-3 table. `seedThrough` runs the same seed in the same order and
      // stops after the phase this gate is responsible for.
      await seedThrough('p2')
    })

    it('builds eight yearly plans, one per crew, over the whole 403-day range', async () => {
      const plans = await yearlyPlans()

      expect(
        plans.map((plan) => plan.code),
        'the seed builds one yearly plan per Phosphate crew and no other yearly plan at all ' +
          '(spec §6) — this query is unfiltered, so a ninth plan fails here too',
      ).toEqual(CREWS.map((crew) => crew.code))

      for (const plan of plans) {
        expect(
          { from: plan.period_start, to: plan.period_end },
          `${plan.code} must span the corpus range; a plan that stops short is not the plan ` +
            'R-4 shows and not the one phase 5 computes against',
        ).toEqual({ from: PLAN_FROM, to: PLAN_TO })

        expect(
          plan.authored,
          `${plan.code} is GENERATED — an authored yearly plan is 403 cells somebody typed, ` +
            'and nobody typed them',
        ).toBe(false)

        expect(
          plan.generated_from_cycle_id,
          `${plan.code} must name the cycle it came from: a plan that cannot say which cycle ` +
            'produced it cannot be regenerated when the cycle changes',
        ).not.toBeNull()

        expect(
          plan.crew_offset,
          `${plan.code} must name its crew offset (PD-61) — the second half of the same fact`,
        ).not.toBeNull()

        expect(plan.live, `${plan.code} is retired in the database it was just seeded into`).toBe(
          true,
        )
      }

      expect(
        new Set(plans.map((plan) => plan.scope_site_id)).size,
        'all eight crews stand at one site. Two sites here means two half-plans, and BR-14 ' +
          'identity would let both answer to the code A1',
      ).toBe(1)
    })

    it("gives every one of the 403 days of every one of the eight the corpus's own cell", async () => {
      const plans = await yearlyPlans()
      const days = await patternDays(plans.map((plan) => plan.id))

      let compared = 0
      const mismatches: string[] = []
      for (const crew of CREWS) {
        const plan = planOf(plans, crew.code)
        const outcome = comparePlan(crew.code, days.get(plan.id) ?? [])
        compared += outcome.compared
        if (outcome.mismatch !== null) mismatches.push(describeMismatch(outcome.mismatch))

        expect(
          (days.get(plan.id) ?? []).length,
          `${crew.code} holds one row per day of the corpus range — a plan with extra rows ` +
            'has days outside its own period, and one with fewer has holes',
        ).toBe(PLAN_DAYS)
      }

      expect(
        mismatches,
        "the seeded plan IS the corpus's plan. B3 proves the generator can produce it; this " +
          'says the seed asked for it — the right cycle, the anchor 2026-01-04 and the eight ' +
          'crew offsets',
      ).toEqual([])

      expect(
        compared,
        'the floor: 8 crews × 403 days = 3,224 cells were actually looked at. A walk that ' +
          'visits nothing reports no mismatches forever',
      ).toBe(PLAN_CELLS)
    })

    it('records the crew offset that produced each plan, on the cycle that produced it', async () => {
      const plans = await yearlyPlans()
      const cycles = await cyclesOf(plans)
      const shifts = await shiftTypesById()
      const kinds = new Map(cycles.map((cycle) => [cycle.id, cycleKindOf(cycle, shifts)]))

      const seeded = plans.map(
        (plan) =>
          `${plan.code} @ ${plan.crew_offset ?? 'no offset'} on ` +
          `${kinds.get(plan.generated_from_cycle_id ?? '') ?? 'no cycle'}`,
      )

      expect(
        seeded,
        'a plan that came out right from the wrong offset is right by luck. A and B are one ' +
          'cycle read half a rotation apart — «مرآة» — so B1 at 7 and A4 at 14 are not ' +
          'interchangeable labels on a correct table, they are what makes the table correct',
      ).toEqual(CREWS.map((crew) => `${crew.code} @ ${crew.crewOffset} on ${crew.cycle}`))
    })

    it('anchors the three cycles at 2026-01-04, boundary Sunday, on the corrected shift types', async () => {
      const plans = await yearlyPlans()
      const cycles = await cyclesOf(plans)
      const shifts = await shiftTypesById()

      expect(
        cycles.length,
        'eight crews are THREE cycles at eight offsets, not eight cycles (spec §6)',
      ).toBe(3)

      for (const cycle of cycles) {
        expect(
          cycle.anchor_date,
          `${cycle.code} must anchor at ${PHOSPHATE_ANCHOR} (PD-58). boundary_day says which ` +
            "WEEKDAY blocks turn over on; it cannot say which Sunday crew A's block starts, " +
            'and the plan gets 1–3 January right only because the phase is anchored outside ' +
            'the range anybody asks it to generate',
        ).toBe(PHOSPHATE_ANCHOR)

        expect(
          cycle.boundary_day,
          `${cycle.code} claims its blocks turn over on Sunday (ISO 7, PD-59) — the claim ` +
            'that makes «every six-hour day is a Sunday» a property of the schema and not a ' +
            'coincidence of the data',
        ).toBe(PHOSPHATE_BOUNDARY_DAY)
      }

      expect(
        cycles.map((cycle) => cycle.cycle_length_days).toSorted((left, right) => left - right),
        'the two fixed cycles run 14 days, the flipping one 28',
      ).toEqual([14, 14, 28])

      const referenced = [
        ...new Set(
          cycles.flatMap((cycle) =>
            cycle.shift_sequence.flatMap((segment) => segment.shift_type_id ?? []),
          ),
        ),
      ]
      const windows = referenced
        .map((id) => {
          const shift = shifts.get(id)
          return shift === undefined ? `${id}: no such shift type` : shiftWindow(shift)
        })
        .toSorted()

      expect(
        windows,
        "spec §6: the prototype's SH-D12 carries handover 06:00, which is on the window's own " +
          'edge and therefore never splits — a plan generated from it is short six hours on ' +
          'every one of the 58 boundary Sundays and looks entirely plausible. Fix the seed, ' +
          'not the generator',
      ).toEqual([MORNING_WINDOW, EVENING_WINDOW].toSorted())

      expect(
        cycles.map((cycle) => cycleSignature(cycle, shifts)).toSorted(),
        'the three sequences are fixed-morning, fixed-evening and the flipping 28-day cycle ' +
          '(PD-60: flipping lives in the sequence, there is no flag to read)',
      ).toEqual(Object.values(CYCLE_SIGNATURES).toSorted())
    })

    it('cuts twelve monthly slices for 2026, each equal to its month of the yearly plan', async () => {
      const plans = await yearlyPlans()
      const plan = planOf(plans, 'A1')
      const slices = await monthlySlices(plan)

      expect(
        slices.map((slice) => slice.period_start),
        "twelve slices cut from A1's yearly plan, one per month of 2026 (spec §6), each " +
          'naming the plan it came from — a slice that cannot say which plan it was cut from ' +
          'cannot be re-cut when the plan changes',
      ).toEqual(MONTHS_2026.map((month) => dateOf(month, 1)))

      expect(
        new Set(slices.map((slice) => slice.id)).size,
        'twelve distinct patterns, not one row re-dated: both a slice and the plan are ' +
          'patterns with BR-14 identity (spec §2.1)',
      ).toBe(SLICE_COUNT)

      for (const [index, slice] of slices.entries()) {
        const month = MONTHS_2026[index] ?? 'a month outside 2026'
        expect(slice.period_end, `${month}'s slice ends on that month's own last day`).toBe(
          dateOf(month, daysInMonth(month)),
        )
        expect(
          { site: slice.scope_site_id, department: slice.scope_department_id },
          `${month}'s slice stands in the plan's own scope — BR-14 identity is (code, ` +
            'site/department, period), and a slice filed against another site is a roster ' +
            'nobody will look for in the right place',
        ).toEqual({ site: plan.scope_site_id, department: plan.scope_department_id })
        expect(
          {
            cycle: slice.generated_from_cycle_id,
            offset: slice.crew_offset,
            authored: slice.authored,
          },
          `${month}'s slice carries A1's own provenance: the same cycle, crew offset 0, generated`,
        ).toEqual({ cycle: plan.generated_from_cycle_id, offset: 0, authored: false })
      }

      const planDays = new Map(
        ((await patternDays([plan.id])).get(plan.id) ?? []).map((day) => [day.date, day]),
      )
      const sliceDays = await patternDays(slices.map((slice) => slice.id))

      let compared = 0
      const differences: string[] = []
      const monthTotals: number[] = []
      for (const [index, slice] of slices.entries()) {
        const month = MONTHS_2026[index] ?? 'a month outside 2026'
        const days = sliceDays.get(slice.id) ?? []
        expect(
          days.map((day) => day.date),
          `${month}'s slice holds that month's days, all of them and only them`,
        ).toEqual(
          Array.from({ length: daysInMonth(month) }, (_, offset) => dateOf(month, offset + 1)),
        )

        let total = 0
        for (const day of days) {
          compared += 1
          total += day.seconds
          const fromPlan = planDays.get(day.date)
          const expected = fromPlan === undefined ? 'no such day in the plan' : dayFingerprint(fromPlan)
          const actual = dayFingerprint(day)
          if (actual !== expected) {
            differences.push(`${slice.code} ${day.date}: the slice says ${actual}, the plan says ${expected}`)
          }
        }
        monthTotals.push(total)
      }

      expect(
        differences,
        'a slice is a CUT of the yearly plan, not a second generation of it. A slice that ' +
          'differs by a day kind or a boundary half-cell is a second answer to the same ' +
          'question, and R-4 and the projections would disagree about the same month',
      ).toEqual([])

      expect(
        monthTotals,
        "A1's twelve months, seconds, straight from the workbook row. This is the sum of the " +
          'pattern days and not المطلوب: the seed lays HOLIDAYS_2026 over the plan, and a ' +
          "holiday changes a day's kind and never its seconds (PD-66)",
      ).toEqual(corpusPattern('A1').monthly_seconds_2026)

      expect(
        {
          one_row: slices[6]?.id === slices[9]?.id,
          july: monthTotals[6],
          october: monthTotals[9],
        },
        '«A1 in July» and «A1 in October» are different rows carrying different demands — ' +
          "168 h against 204 h in gate.md's own month strip. A system that keyed a pattern " +
          'on the bare code would answer one of those months with the other',
      ).toEqual({ one_row: false, july: 168 * 3600, october: 204 * 3600 })

      expect(
        slices.length,
        'the floor: twelve slices were checked, one per month of 2026',
      ).toBe(SLICE_COUNT)

      expect(
        compared,
        'the floor: every one of the 365 days of 2026 was compared against the plan',
      ).toBe(SLICE_CELLS)
    })

    it('names the wrong cell when there is one — the control on the comparison itself', async () => {
      const plans = await yearlyPlans()
      const a1 = planOf(plans, 'A1')
      const b3 = planOf(plans, 'B3')

      expect(
        phosphateSecondsOn('A1', FIRST_BOUNDARY_SUNDAY),
        'the corpus gives A1 six hours on the first boundary Sunday — the handover split',
      ).toBe(6 * 3600)
      expect(
        phosphateSecondsOn('B3', LAST_PLANNED_DAY),
        'the corpus gives B3 a whole twelve-hour day on the last day of the range',
      ).toBe(12 * 3600)

      // The violation a generator blind to `handover_moment` would write: the arriving crew
      // credited with the whole day it only half worked.
      const brokenSplit = await ownerPool().query(
        `UPDATE pattern_day SET seconds = $3
          WHERE roster_pattern_id = $1 AND date = $2::date`,
        [a1.id, FIRST_BOUNDARY_SUNDAY, 12 * 3600],
      )
      const brokenTail = await ownerPool().query(
        `UPDATE pattern_day SET seconds = $3
          WHERE roster_pattern_id = $1 AND date = $2::date`,
        [b3.id, LAST_PLANNED_DAY, 6 * 3600],
      )

      expect(
        [brokenSplit.rowCount, brokenTail.rowCount],
        'the control has to corrupt two real cells; if it updated nothing it would be proving ' +
          'that the comparison notices a missing row, which is a different claim',
      ).toEqual([1, 1])

      const days = await patternDays([a1.id, b3.id, planOf(plans, 'A2').id])

      expect(
        comparePlan('A1', days.get(a1.id) ?? []).mismatch,
        'the comparison must name the corrupted cell, by date and with both numbers — and it ' +
          'is the fourth cell of the plan, so a detector that always returns the first one ' +
          'fails here',
      ).toEqual({ code: 'A1', date: FIRST_BOUNDARY_SUNDAY, seeded: 12 * 3600, corpus: 6 * 3600 })

      expect(
        comparePlan('B3', days.get(b3.id) ?? []).mismatch,
        'and the last cell of the last crew, so a walk that stops early fails here',
      ).toEqual({ code: 'B3', date: LAST_PLANNED_DAY, seeded: 6 * 3600, corpus: 12 * 3600 })

      expect(
        comparePlan('A2', days.get(planOf(plans, 'A2').id) ?? []).mismatch,
        'and A2, untouched in the same run, is still the corpus\'s — a detector that flags ' +
          'everything is as useless as one that flags nothing',
      ).toBeNull()
    })
  })
})

describe('site-usable GAS and Golden demo cycles', () => {
  it('seeds 12-hour GAS and 16-hour Golden cycles on shift types their sites can use', async () => {
    await seedThrough('p2')
    const { rows } = await ownerPool().query<{
      cycle_code: string
      site_id: string
      anchor_date: string
      cycle_length_days: number
      sequence: { shift_type_id: string | null; days: number }[]
      shift_type_id: string
      shift_site_id: string | null
      nominal_seconds: number
    }>(
      `SELECT c.code AS cycle_code, c.scope_site_id AS site_id,
              c.anchor_date::text AS anchor_date, c.cycle_length_days, c.shift_sequence AS sequence,
              segment.value->>'shift_type_id' AS shift_type_id,
              st.site_id AS shift_site_id, st.nominal_seconds
         FROM cycle_definition c
         JOIN site s ON s.id = c.scope_site_id
         CROSS JOIN LATERAL jsonb_array_elements(c.shift_sequence) AS segment(value)
         JOIN shift_type st ON st.id = segment.value->>'shift_type_id'
        WHERE c.code IN ('GAS-ALT12', 'GLD-GUARD16')`,
    )
    expect(rows.map((row) => row.cycle_code).toSorted()).toEqual(['GAS-ALT12', 'GLD-GUARD16'])
    const hours = new Map([['GAS-ALT12', 12 * 3600], ['GLD-GUARD16', 16 * 3600]])
    const sites = new Map([['GAS-ALT12', siteId('GAS')], ['GLD-GUARD16', siteId('GLD')]])
    for (const row of rows) {
      expect(row.site_id).toBe(sites.get(row.cycle_code))
      expect(row.shift_site_id === null || row.shift_site_id === row.site_id).toBe(true)
      expect(row.nominal_seconds).toBe(hours.get(row.cycle_code))
    }
    const gas = rows.find((row) => row.cycle_code === 'GAS-ALT12')!
    expect(gas.cycle_length_days).toBe(8)
    expect(gas.anchor_date).toBe('2026-04-28')
    expect(gas.sequence.map((segment) => segment.days)).toEqual([4, 4])
    expect(gas.sequence[1]?.shift_type_id).toBeNull()
  }, 120_000)
})

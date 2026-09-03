import type { BoundaryRole, DayKind, GenerateSummary } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fixtureId } from '../../fixtures/p0/index.js'
import {
  PHOSPHATE,
  PHOSPHATE_ANCHOR,
  PHOSPHATE_BOUNDARY_DAY,
  phosphateSecondsOn,
  seedCycleFixture,
  seedOrgFixture,
  seedShiftTypesFixture,
  type CycleFixture,
  type ShiftTypesFixture,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-2 exit gate, `gate.md` §2 row `gates/p2/generator-handover-split.spec.ts`
 * (FR-ROS-3a, spec §2.1):
 *
 *   «06:00–18:00 @ 12:00 ⇒ 6 h + 6 h with `boundary_split = true`; 18:00–06:00 @ 18:00 ⇒
 *   whole 12 h, no split; 06:00–18:00 @ 10:00 ⇒ 4 h + 8 h with no code path specific to
 *   it; a shift with `handover_moment NULL` never splits; closure: one morning block =
 *   `6 + 6×12 + 6 = 84 h` over 8 calendar days, one evening block = `7 × 12 = 84 h` over
 *   7 days»
 *
 * THE CORPUS FAILURE THIS IS ABOUT. Phosphate's A1 and B1 each carry 58 six-hour days
 * across the 403-day plan and every one of them is a Sunday; A2 and B2 — same site, same
 * fortnightly cycle, same twelve-hour shift, same eight crews — carry none at all. Two
 * columns account for the entire difference: 12:00 is STRICTLY INSIDE 06:00–18:00, and
 * 18:00 is the EDGE of 18:00–06:00. So the six-hour day is generated out of `shift_type`
 * and is never a flag on a pattern, and a site that moves its handover needs a
 * configuration change rather than a data migration (FR-ROS-1).
 *
 * WHY EVERY NUMBER BELOW IS A DAY AND NOT A MONTH. The prototype's `SH-D12` carries
 * `handover: '06:00'` — a moment on the window's edge, which never splits — and spec §6
 * says to fix the seed and not the generator. What that wrong value produces is not a
 * year that looks broken. A fixed-morning cycle handed over at 06:00 generates A2's
 * monthly table, `168 · 168 · 204 · 192 · 192 · 168 · 168 · 192 · 192 · 204 · 168 · 168`,
 * and A1's true table agrees with it in EIGHT of the twelve months of 2026; the four that
 * differ are out by exactly six hours each and every one of them is still a plausible
 * multiple of six. R-4's month strip cannot see this defect. Only the days can — so
 * everything here is a `pattern_day` row read back out of the database after going
 * through `POST /api/cycles/{id}/generate`.
 *
 * The two halves are also two different facts, which is why `boundary_role` is asserted
 * beside `seconds` everywhere below: on 2026-01-04 the A crew is `incoming` (it arrives
 * at 12:00 and works to 18:00) and on 2026-01-11 it is `outgoing` (it works from 06:00
 * and hands over at 12:00). The B crew stands at the opposite end of both Sundays, which
 * is what «مرآة» means and why both crews book six hours on the SAME day — one arriving
 * and one leaving. Six hours because he is arriving and six hours because he is leaving
 * are different facts about the same number, and R-4 and R-11 both show which.
 *
 * Red until P2-T04, which owns `generator/boundary.ts` and `POST /cycles/{id}/generate`.
 * Today `generateFromCycle` throws «P2-T04 owes it» behind a route that does not exist.
 */

// ------------------------------------------------------------------ golden numbers

/** The half-shift: 6 h. The corpus's own A1 cell on each of its 58 boundary Sundays. */
const SIX_HOURS = 21_600
/** A whole twelve-hour shift — every interior day of a Phosphate block. */
const TWELVE_HOURS = 43_200
/** The outgoing half of a 06:00–18:00 shift handed over at 10:00: `10:00 − 06:00`. */
const FOUR_HOURS = 14_400
/** The incoming half of that same shift (`18:00 − 10:00`), and the office day's length. */
const EIGHT_HOURS = 28_800
/** One block: `6 + 6×12 + 6` = `7 × 12` = 84 h. The number the 403-day plan rests on. */
const BLOCK_SECONDS = 302_400

/** The cycle anchor, and the Sunday crew A arrives at the handover. */
const ENTRY_SUNDAY = '2026-01-04'
/** The Sunday crew A hands over and leaves — the eighth calendar day of the same block. */
const EXIT_SUNDAY = '2026-01-11'
/** Three whole cycles' worth of range: two blocks and the rest week between them. */
const RANGE_TO = '2026-01-25'

/** The six days between the two boundary Sundays: whole shifts, no halves. */
const INTERIOR_DAYS = [
  '2026-01-05',
  '2026-01-06',
  '2026-01-07',
  '2026-01-08',
  '2026-01-09',
  '2026-01-10',
] as const

/** The rest half of the fixed-morning cycle, after the exit Sunday. */
const REST_WEEK = [
  '2026-01-12',
  '2026-01-13',
  '2026-01-14',
  '2026-01-15',
  '2026-01-16',
  '2026-01-17',
] as const

/** Every boundary Sunday inside `[ENTRY_SUNDAY, RANGE_TO]`. All four are Sundays (PD-59). */
const BOUNDARY_SUNDAYS = ['2026-01-04', '2026-01-11', '2026-01-18', '2026-01-25'] as const

/** A row per date in `[2026-01-04, 2026-01-25]` — a rest day is a row, not a gap. */
const RANGE_DAYS = 22

// ----------------------------------------------------------------------- the world

type DayRow = {
  date: string
  day_kind: DayKind
  seconds: number
  shift_type_id: string | null
  boundary_split: boolean
  boundary_role: BoundaryRole | null
}

type Generated = {
  patternId: string
  summary: GenerateSummary['patterns'][number]
  days: DayRow[]
}

let app: TestApp
let agent: Agent
let siteId: string
let shifts: ShiftTypesFixture
let cycles: CycleFixture

/**
 * `[work 7, rest 7]` on fourteen days, boundary Sunday, anchored 2026-01-04 — Phosphate's
 * fixed cycle with ONE THING CHANGED, the shift type. Every other column is the constant
 * the fixture uses, so a difference in what comes out is a difference in `handover_moment`
 * and can be nothing else.
 */
async function cycleOn(shiftTypeId: string, options: { n: number; code: string }): Promise<string> {
  const id = fixtureId('CYCX', options.n)
  await ownerPool().query(
    `INSERT INTO cycle_definition
       (id, scope_site_id, code, name_ar, cycle_length_days, boundary_day, anchor_date,
        shift_sequence, transition_day_rule, created_by)
     VALUES ($1, $2, $3, $4, 14, $5, $6::date, $7::jsonb, 'split_at_handover', 'fixture')`,
    [
      id,
      siteId,
      options.code,
      `دورة اختبار — ${options.code}`,
      PHOSPHATE_BOUNDARY_DAY,
      PHOSPHATE_ANCHOR,
      JSON.stringify([
        { shift_type_id: shiftTypeId, days: 7 },
        { shift_type_id: null, days: 7 },
      ]),
    ],
  )
  return id
}

/** The Phosphate morning window with its handover moved to `hh:00`. Nothing else differs. */
async function morningHandedOverAt(hour: number): Promise<{ id: string; nominalSeconds: number }> {
  const id = fixtureId('SHFTH', hour)
  const label = `${String(hour).padStart(2, '0')}:00`
  const { rows } = await ownerPool().query<{ nominal_seconds: number }>(
    `INSERT INTO shift_type
       (id, site_id, code, name_ar, window_start, window_end, crosses_midnight,
        nominal_seconds, handover_moment, created_by)
     VALUES ($1, NULL, $2, $3, '06:00', '18:00', false, 43200, $4::time, 'fixture')
     RETURNING nominal_seconds`,
    [id, `SH-H${String(hour).padStart(2, '0')}`, `صباحي — تسليم ${label}`, label],
  )
  return { id, nominalSeconds: rows[0]!.nominal_seconds }
}

/** Generates through the endpoint, then reads the `pattern_day` rows it actually wrote. */
async function generate(
  cycleId: string,
  options: { code: string; from?: string; to?: string; crewOffset?: number },
): Promise<Generated> {
  const response = await agent.post(`/api/cycles/${cycleId}/generate`).send({
    from: options.from ?? ENTRY_SUNDAY,
    to: options.to ?? RANGE_TO,
    period_kind: 'date_range',
    crew_offsets: [options.crewOffset ?? 0],
    pattern_codes: [options.code],
  })
  expect(response.status, response.text).toBeLessThan(300)

  const summary = response.body as GenerateSummary
  expect(summary.patterns, 'one generated pattern per crew offset, in the order asked for').toHaveLength(1)
  const pattern = summary.patterns[0]!
  expect(
    pattern.crew_offset,
    'the pattern is the crew that was asked for — A and B are one cycle read half a rotation apart, and a generator that ignored the offset would answer with the wrong crew and every day below would still be twelve hours',
  ).toBe(options.crewOffset ?? 0)
  expect(pattern.code, 'and it is the pattern the request named').toBe(options.code)

  const { rows } = await ownerPool().query<DayRow>(
    `SELECT date::text AS date, day_kind, seconds, shift_type_id, boundary_split, boundary_role
       FROM pattern_day
      WHERE roster_pattern_id = $1
      ORDER BY date`,
    [pattern.roster_pattern_id],
  )
  return { patternId: pattern.roster_pattern_id, summary: pattern, days: rows }
}

function on(generated: Generated, date: string): DayRow | undefined {
  return generated.days.find((day) => day.date === date)
}

/**
 * A date the plan says nothing about is worth zero hours. That is the reading under which
 * «nothing on the 11th» is one claim rather than two, and the row-count assertion beside
 * every use of it is what stops a generation that produced no rows at all from passing.
 */
function secondsOn(generated: Generated, date: string): number {
  return on(generated, date)?.seconds ?? 0
}

function secondsBetween(generated: Generated, from: string, to: string): number {
  return generated.days.reduce(
    (total, day) => (day.date >= from && day.date <= to ? total + day.seconds : total),
    0,
  )
}

/** The detector the «never splits» cases are about, over rows rather than over a rule. */
function splitDaysOf(generated: Generated): string[] {
  return generated.days.filter((day) => day.boundary_split).map((day) => day.date)
}

describe('the generator boundary day — FR-ROS-3a, spec §2.1', () => {
  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    const org = await seedOrgFixture()
    siteId = org.siteId
    shifts = await seedShiftTypesFixture()
    cycles = await seedCycleFixture({ siteId, shifts })
    agent = (await app.asStaff()).agent
  })

  describe('the numbers this file asserts', () => {
    it('are the corpus cells, and the month strip cannot see the difference between them', () => {
      expect(PHOSPHATE_ANCHOR, 'the range starts on the cycle anchor (PD-58)').toBe(ENTRY_SUNDAY)

      expect(phosphateSecondsOn('A1', ENTRY_SUNDAY), 'A1 arrives at the handover on 2026-01-04').toBe(SIX_HOURS)
      expect(phosphateSecondsOn('A1', EXIT_SUNDAY), 'and leaves at it on 2026-01-11').toBe(SIX_HOURS)
      expect(phosphateSecondsOn('A1', '2026-01-05'), 'the days between are whole shifts').toBe(TWELVE_HOURS)
      expect(phosphateSecondsOn('A1', '2026-01-12'), 'and the rest half of the cycle is empty').toBe(0)
      expect(
        phosphateSecondsOn('A2', ENTRY_SUNDAY),
        'the evening crew took the WHOLE shift on the same Sunday — its handover is on the edge',
      ).toBe(TWELVE_HOURS)
      expect(phosphateSecondsOn('A2', EXIT_SUNDAY), 'and has nothing left over for the 11th').toBe(0)

      expect(PHOSPHATE.patterns.A1?.six_hour_day_count, 'A1: 58 six-hour Sundays in 403 days').toBe(58)
      expect(
        PHOSPHATE.patterns.A2?.six_hour_day_count,
        'A2: none at all, on the same site with a shift of the same length',
      ).toBe(0)

      // 58 half-days against none, and the yearly tables still agree in two thirds of the
      // months. This is the whole argument for asserting days below and never a month.
      const a1 = PHOSPHATE.patterns.A1?.monthly_hours_2026 ?? []
      const a2 = PHOSPHATE.patterns.A2?.monthly_hours_2026 ?? []
      expect(a1, 'twelve months of 2026').toHaveLength(12)
      expect(
        a1.filter((hours, month) => hours === a2[month]),
        'months where a pattern with 58 half-days and one with none report the same total',
      ).toHaveLength(8)
    })
  })

  describe('06:00–18:00 handed over at 12:00 — the handover is strictly inside the window', () => {
    it('books six hours on the Sunday the crew arrives and six on the Sunday it leaves', async () => {
      const morning = await generate(cycles.fixedMorningId, { code: 'A1' })

      const entry = on(morning, ENTRY_SUNDAY)
      expect(entry?.seconds, 'the arriving crew works 12:00 → 18:00 of a 06:00–18:00 shift').toBe(SIX_HOURS)
      expect(entry?.day_kind, 'a half-shift is still a worked day').toBe('work')
      expect(entry?.boundary_split, 'R-4 renders this as a half-cell and needs to be told it is one').toBe(true)
      expect(
        entry?.boundary_role,
        'INCOMING: six hours because he is arriving. The role is the fact, the 21600 is only the number',
      ).toBe('incoming')
      expect(entry?.shift_type_id, 'the shift being taken over is the morning shift').toBe(shifts.morningId)

      const exit = on(morning, EXIT_SUNDAY)
      expect(exit?.seconds, 'the leaving crew works 06:00 → 12:00 of the same shift').toBe(SIX_HOURS)
      expect(exit?.day_kind, 'the eighth calendar day of the block is worked, not rested').toBe('work')
      expect(exit?.boundary_split, 'the other end of the block is a half-cell too, not a whole day').toBe(true)
      expect(
        exit?.boundary_role,
        'OUTGOING: six hours because he is leaving — the mirror crew books the incoming half of this same Sunday',
      ).toBe('outgoing')
      expect(exit?.shift_type_id, 'still the morning shift; it is the crew that changes, not the shift').toBe(
        shifts.morningId,
      )
    })

    it('leaves the six days between whole and the six after it empty', async () => {
      const morning = await generate(cycles.fixedMorningId, { code: 'A1' })

      expect(
        morning.days,
        'a row for every date in the range — a rest day is a fact about the plan, not a gap in it',
      ).toHaveLength(RANGE_DAYS)

      for (const date of INTERIOR_DAYS) {
        expect(secondsOn(morning, date), `${date} is inside the block and is worked end to end`).toBe(TWELVE_HOURS)
        expect(on(morning, date)?.boundary_split, `${date} is not a boundary and must not be marked as one`).toBe(false)
        expect(on(morning, date)?.boundary_role, `${date} has no half to be a role in`).toBeNull()
      }

      for (const date of REST_WEEK) {
        expect(on(morning, date)?.day_kind, `${date} is in the rest half of the cycle`).toBe('rest')
        expect(secondsOn(morning, date), `${date} demands nothing of the employee`).toBe(0)
      }

      expect(
        splitDaysOf(morning),
        'the split days of the range are the boundary Sundays and nothing else (PD-59)',
      ).toEqual([...BOUNDARY_SUNDAYS])
      expect(
        morning.summary.boundary_split_days,
        'the summary R-2 shows before its dialog closes counts the same days the rows hold',
      ).toBe(BOUNDARY_SUNDAYS.length)
    })
  })

  describe('18:00–06:00 handed over at 18:00 — the handover is the window edge', () => {
    it('transfers the whole twelve hours and splits nothing', async () => {
      const evening = await generate(cycles.fixedEveningId, { code: 'A2' })
      const morning = await generate(cycles.fixedMorningId, { code: 'A1' })

      expect(evening.days, 'a row for every date in the range').toHaveLength(RANGE_DAYS)
      expect(
        secondsOn(evening, ENTRY_SUNDAY),
        'the handover is the moment the shift begins, so the arriving crew takes all twelve hours',
      ).toBe(TWELVE_HOURS)
      expect(on(evening, ENTRY_SUNDAY)?.boundary_split, 'nothing was split — there is no half to mark').toBe(false)
      expect(on(evening, ENTRY_SUNDAY)?.boundary_role, 'and therefore no role either (0200 CHECK)').toBeNull()

      for (const date of INTERIOR_DAYS) {
        expect(secondsOn(evening, date), `${date} is a whole evening shift`).toBe(TWELVE_HOURS)
      }

      expect(
        secondsOn(evening, EXIT_SUNDAY),
        'the block was seven whole shifts and ended on the 10th — nothing of it is left for the 11th',
      ).toBe(0)
      expect(on(evening, EXIT_SUNDAY)?.day_kind, 'the 11th is rest, in full').toBe('rest')

      expect(
        splitDaysOf(evening),
        'no six-hour day anywhere in the range — which is why A2 and B2 have none in all 403 days while A1 and B1 have all 58',
      ).toEqual([])
      expect(evening.summary.boundary_split_days, 'and the summary agrees with the rows').toBe(0)

      // The positive control. Same query, same range, same world, one column different.
      expect(
        splitDaysOf(morning),
        'the same detector finds four on the morning cycle, so the empty list above is a fact about the shift and not a broken scan',
      ).toEqual([...BOUNDARY_SUNDAYS])
    })
  })

  describe('06:00–18:00 handed over at 10:00 — 4 + 8, and no code path is specific to 12:00', () => {
    it('splits the boundary day at whatever moment the shift declares', async () => {
      const tenOClock = await cycleOn(shifts.tenOClockId, { n: 90, code: 'CY-PHOS-FM-10' })
      const ten = await generate(tenOClock, { code: 'X10' })

      expect(
        secondsOn(ten, ENTRY_SUNDAY),
        'incoming = window end − handover = 18:00 − 10:00. Nothing in the generator knows the number 12:00',
      ).toBe(EIGHT_HOURS)
      expect(on(ten, ENTRY_SUNDAY)?.boundary_role, 'the crew arriving at 10:00').toBe('incoming')
      expect(
        on(ten, ENTRY_SUNDAY)?.boundary_split,
        'an eight-hour cell on a twelve-hour shift is a HALF-day and R-4 must be told so — a site that moved its handover would otherwise silently stop rendering half-cells',
      ).toBe(true)

      expect(
        secondsOn(ten, EXIT_SUNDAY),
        'outgoing = handover − window start = 10:00 − 06:00. The same two subtractions, at a different moment',
      ).toBe(FOUR_HOURS)
      expect(on(ten, EXIT_SUNDAY)?.boundary_role, 'the crew leaving at 10:00').toBe('outgoing')
      expect(
        on(ten, EXIT_SUNDAY)?.boundary_split,
        'and so is the four-hour cell at the other end — the flag follows the handover, not the number 21600',
      ).toBe(true)

      expect(
        secondsBetween(ten, ENTRY_SUNDAY, EXIT_SUNDAY),
        '8 + 6×12 + 4 = 84 h — a site that moves its handover moves hours between two days and changes no total (FR-ROS-1)',
      ).toBe(BLOCK_SECONDS)
    })

    it('changes the two boundary days and no other day of the plan', async () => {
      const tenOClock = await cycleOn(shifts.tenOClockId, { n: 90, code: 'CY-PHOS-FM-10' })
      const ten = await generate(tenOClock, { code: 'X10' })
      const morning = await generate(cycles.fixedMorningId, { code: 'A1' })

      expect(ten.days, 'a row for every date in the range').toHaveLength(RANGE_DAYS)
      expect(
        ten.days.filter((day) => secondsOn(morning, day.date) !== day.seconds).map((day) => day.date),
        'the only cells a 10:00 handover moves are the boundary Sundays — the difference is configuration, not a data migration',
      ).toEqual([...BOUNDARY_SUNDAYS])
    })
  })

  describe('a shift with handover_moment NULL', () => {
    it('never produces a boundary_split day at all', async () => {
      const officeCycle = await cycleOn(shifts.officeId, { n: 91, code: 'CY-OFFICE' })
      const office = await generate(officeCycle, { code: 'OFC' })
      const morning = await generate(cycles.fixedMorningId, { code: 'A1' })

      expect(
        splitDaysOf(office),
        'an eight-hour office day has no handover, so there is no moment at which to cut it in two',
      ).toEqual([])
      expect(
        office.days.filter((day) => day.boundary_role !== null).map((day) => day.date),
        'and no day carries a role, which migration 0200 CHECKs against boundary_split anyway',
      ).toEqual([])
      expect(office.summary.boundary_split_days, 'the summary says none either').toBe(0)

      expect(
        secondsOn(office, ENTRY_SUNDAY),
        'the boundary Sunday is a whole eight-hour day like every other work day of the block',
      ).toBe(EIGHT_HOURS)

      // Floors, so the two empty lists above are drawn from something rather than nothing.
      expect(office.days, 'a row for every date in the range').toHaveLength(RANGE_DAYS)
      expect(
        office.days.filter((day) => day.day_kind === 'work'),
        'fourteen work days were generated for the detector to have looked at',
      ).toHaveLength(14)
      expect(
        splitDaysOf(morning),
        'positive control: the same detector over the same range finds four on a shift that does declare a handover',
      ).toEqual([...BOUNDARY_SUNDAYS])
    })
  })

  describe('closure — a block is seven shifts whichever end of it you are standing at', () => {
    it('sums one morning block to 84 h over eight calendar days', async () => {
      const morning = await generate(cycles.fixedMorningId, { code: 'A1' })

      expect(
        morning.days.filter((day) => day.date >= ENTRY_SUNDAY && day.date <= EXIT_SUNDAY),
        'entry Sunday + six interior days + exit Sunday',
      ).toHaveLength(8)
      expect(
        secondsBetween(morning, ENTRY_SUNDAY, EXIT_SUNDAY),
        '6 + 6×12 + 6 = 84 h = seven twelve-hour shifts. If this ever stopped holding, every monthly total would still look plausible and every one of them would be wrong',
      ).toBe(BLOCK_SECONDS)
    })

    it('sums one evening block to the same 84 h over seven', async () => {
      const evening = await generate(cycles.fixedEveningId, { code: 'A2' })

      expect(
        evening.days.filter((day) => day.seconds > 0 && day.date <= EXIT_SUNDAY).map((day) => day.date),
        'seven whole shifts, the 4th through the 10th — the block ends before the Sunday a morning block would still hold half of',
      ).toEqual([ENTRY_SUNDAY, ...INTERIOR_DAYS])
      expect(
        secondsBetween(evening, ENTRY_SUNDAY, '2026-01-10'),
        '7 × 12 = 84 h — the same block worth of work, in one calendar day less',
      ).toBe(BLOCK_SECONDS)
    })
  })

  describe('outgoing + incoming = the shift nominal seconds', () => {
    it('holds at every handover moment from 06:00 to 18:00 on the hour', async () => {
      const results: {
        handover: string
        outgoing: number
        incoming: number
        nominal: number
        block: number
        splitDays: string[]
      }[] = []

      for (let hour = 6; hour <= 18; hour += 1) {
        const label = `${String(hour).padStart(2, '0')}:00`
        const shift = await morningHandedOverAt(hour)
        const cycleId = await cycleOn(shift.id, { n: hour, code: `CY-H${String(hour).padStart(2, '0')}` })
        const generated = await generate(cycleId, {
          code: `H${String(hour).padStart(2, '0')}`,
          to: EXIT_SUNDAY,
        })
        expect(generated.days, `${label}: one row per date of the block`).toHaveLength(8)
        results.push({
          handover: label,
          outgoing: secondsOn(generated, EXIT_SUNDAY),
          incoming: secondsOn(generated, ENTRY_SUNDAY),
          nominal: shift.nominalSeconds,
          block: secondsBetween(generated, ENTRY_SUNDAY, EXIT_SUNDAY),
          splitDays: splitDaysOf(generated),
        })
      }

      expect(results, 'thirteen handover moments, 06:00 through 18:00 on the hour').toHaveLength(13)

      for (const result of results) {
        expect(
          result.outgoing + result.incoming,
          `${result.handover}: the two ends of the boundary day are one shift between them — both sides of this read from the database, not from a helper`,
        ).toBe(result.nominal)
        expect(
          result.block,
          `${result.handover}: the block is seven shifts wherever the handover sits in the window`,
        ).toBe(BLOCK_SECONDS)
      }

      // The arithmetic of spec §2.1 in full, and of migration 0200's comment on
      // `handover_moment`, which states it with no exception for the edges:
      // outgoing = handover − 06:00, incoming = 18:00 − handover.
      expect(
        results.map((result) => [result.handover, result.outgoing, result.incoming]),
        'one subtraction pair per hour — 06:00 and 18:00 fall out of the same two expressions with one side at zero, which is what "transfers whole" means',
      ).toEqual([
        ['06:00', 0, 43_200],
        ['07:00', 3_600, 39_600],
        ['08:00', 7_200, 36_000],
        ['09:00', 10_800, 32_400],
        ['10:00', 14_400, 28_800],
        ['11:00', 18_000, 25_200],
        ['12:00', 21_600, 21_600],
        ['13:00', 25_200, 18_000],
        ['14:00', 28_800, 14_400],
        ['15:00', 32_400, 10_800],
        ['16:00', 36_000, 7_200],
        ['17:00', 39_600, 3_600],
        ['18:00', 43_200, 0],
      ])

      expect(
        results.filter((result) => result.splitDays.length > 0).map((result) => result.handover),
        'a day is split exactly when the handover is STRICTLY inside the window; on either edge the shift transfers whole and nothing is marked',
      ).toEqual(['07:00', '08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00'])
    })
  })
})

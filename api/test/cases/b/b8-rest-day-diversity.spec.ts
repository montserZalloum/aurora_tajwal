import type { GenerateSummary, RequiredHoursResponse, RosterHoursResponse } from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fixtureId } from '../../fixtures/p0/index.js'
import type { OrgFixture } from '../../fixtures/p1/index.js'
import {
  JULY,
  datesOf,
  isoWeekday,
  seedAssignmentFixture,
  seedContractFixture,
  seedOrgFixture,
  seedShiftTypesFixture,
  type ShiftTypesFixture,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * **Case B8** — «JPMC M1 = Fri+Sat off (176h); M2–M5 = single non-Friday rest days (216h);
 * K = no rest at all (248h)» ⇒ *rest-day diversity* (`docs/requirements.md` line 488,
 * Group B row B8; source: JPMC helper).
 *
 * `gate.md` §2, row `api/test/cases/b/b8-rest-day-diversity.spec.ts`, verbatim:
 *
 *   > JPMC July: `M1` (Fri + Sat off) = 176 h, `M2`…`M5` (one non-Friday rest day) =
 *   > 216 h, `K` (no rest) = 248 h — **generated from cycle definitions, not typed**
 *
 * **The corpus failure this is about.** One client, one month, one eight-hour office day —
 * and SIX different answers to «when does he rest». The JPMC helper sheet holds them as
 * six hand-typed columns, which is how they came to disagree: nothing in the workbook
 * connects M2's Mondays to M4's Tuesdays except that a person typed both, and nothing at
 * all checks that a column with four rest cells put them on the four dates it meant.
 *
 * The clause the gate row ends on is therefore its real subject. FR-ROS-1 claims the
 * roster engine is «maximally configurable», and the only honest test of that claim is to
 * build all seven of these conventions FROM PARAMETERS — a cycle length, an anchor date
 * and an ordered sequence of work/rest segments — and never once from a typed month. So
 * every pattern below arrives through `POST /api/cycles/{id}/generate`. Nothing in this
 * file calls `corpusMonth()`. If the generator cannot express six rest conventions from
 * parameters alone, «maximally configurable» is not true and this is where it shows.
 *
 * That is a deliberate departure from `api/test/fixtures/p2/index.ts`, whose header lists
 * B8 among the AUTHORED cases, and from `b3-phosphate-403-day-plan.spec.ts`, which says
 * the same. Both were written before this row's last clause was read closely. B3 remains
 * the case that compares a generated plan against a committed workbook vector; B8 is the
 * case that asks whether the generator can be CONFIGURED into six shapes at all, and it
 * cannot ask that from a transcription. Reported alongside this file rather than fixed in
 * the fixture module's prose, which no spec may edit.
 *
 * ## A correction to the gate row, recorded in DECISIONS.md
 *
 * `gate.md` calls M2…M5 «one non-Friday rest day». **M3 is not one.** M2, M4 and M5 are
 * exactly that — one weekday each, Monday, Tuesday and Sunday. M3 is a FOURTEEN-day cycle
 * that rests on ALTERNATE Friday+Saturday PAIRS: 10 and 11 July, then 24 and 25, and it
 * WORKS three of July's five Fridays (3, 17 and 31).
 *
 * All four total 27 work days and 216 h, and that is exactly why the error survived. A
 * check on the monthly total cannot see it; a check on the rest-day COUNT cannot see it
 * either, because M3 has four rest days like the other three. Only the DATES tell them
 * apart, which is why every convention below is asserted date by date and why the
 * comparator gets fed a phase-shifted M3 before it is trusted.
 *
 * ## What is asserted
 *
 *   1. Each of the seven patterns' rest DATES, not its rest count.
 *   2. Each of the seven totals in seconds, through المطلوب for a contract assigned to it.
 *   3. M1's nine rest days are five Fridays and four Saturdays — July 2026 holds one more
 *      Friday than Saturday, and a hand-typed «Fri + Sat off» month gets that wrong in a
 *      month nobody re-reads.
 *   4. K holds ZERO `pattern_day` rows of kind `rest`, and its Fridays are work days.
 *   5. No generated day is a `boundary_split`. The office shift is 07:00–15:00 with
 *      `handover_moment` NULL, so there is nothing to split; a six-hour day appearing here
 *      would mean the generator invented a handover. K's cycle DECLARES `boundary_day = 7`
 *      to make the point sharper: a boundary weekday is not a half-shift.
 *   6. A floor: seven patterns × 31 days = 217 `pattern_day` cells were compared. A
 *      generator that produced nothing must not pass by comparing nothing.
 *
 * July 2026 carries no public holiday anywhere in the JPMC workbook, so no calendar is
 * seeded, المطلوب and `roster_hours` must come back EQUAL for all seven, and any
 * difference between them is a PH day the walk invented (PRD-INV-22).
 *
 * Red until **P2-T04** (`POST /cycles/{id}/generate`) and **P2-T09** (`GET /required-hours`,
 * `GET /roster-hours`). Both answer 404 today. The four cases in the first describe are
 * arithmetic over the golden numbers and the comparator, and are green now and stay green.
 */

// -------------------------------------------------------------- golden numbers

/** The month the whole case is stated in. */
const PERIOD = JULY

/** The generated window, INCLUSIVE at both ends — spec §2.1's `[from_date, to_date]`. */
const FROM = '2026-07-01'
const TO = '2026-07-31'

const DAYS_IN_JULY = 31

const HOUR = 3600

/** The eight-hour office day: `SH-D8`, 07:00–15:00, `handover_moment` NULL. Never splits. */
const OFFICE_DAY_SECONDS = 8 * HOUR

/** Seven patterns × 31 days. The floor under every cell-for-cell walk in this file. */
const CELL_COUNT = 217

/** ISO weekdays, 1 = Monday … 7 = Sunday. */
const MONDAY = 1
const TUESDAY = 2
const WEDNESDAY = 3
const FRIDAY = 5
const SATURDAY = 6
const SUNDAY = 7

/** July 2026 holds five Fridays and four Saturdays. Assertion 3 is about this asymmetry. */
const JULY_FRIDAYS = ['2026-07-03', '2026-07-10', '2026-07-17', '2026-07-24', '2026-07-31'] as const
const JULY_SATURDAYS = ['2026-07-04', '2026-07-11', '2026-07-18', '2026-07-25'] as const

/**
 * One rest convention at JPMC, as a CYCLE and as the month it must produce.
 *
 * `segments` and `anchor` are the whole input: the generator gets a length, a phase
 * (PD-58) and an ordered run of work/rest days, and nothing else. `restDates`, `workDays`
 * and `seconds` are the output the corpus demands. Nothing derives one side from the
 * other — that is the point of writing both down.
 */
type Convention = {
  readonly code: string
  readonly nameAr: string
  /** PD-58, the cycle's phase. Its weekday is what puts the rest run where it lands. */
  readonly anchor: string
  /** The weekday of `anchor`, written out so a mistyped date fails at the transcription. */
  readonly anchorWeekday: number
  readonly cycleLengthDays: number
  readonly segments: readonly (readonly [kind: 'work' | 'rest', days: number])[]
  /**
   * PD-59. NULL for a cycle whose segments are not whole weeks, which is six of the seven.
   * K's single seven-day work segment IS a whole week, so K may declare Sunday — and must
   * still generate no half-day, because the office shift has no handover.
   */
  readonly boundaryDay: number | null
  /**
   * The ISO weekdays this convention rests on, or `null` when NO weekday set reproduces
   * it. M3 is the null: its rest days are Fridays and Saturdays, but only two of the five
   * Fridays and two of the four Saturdays, so «rests on Friday and Saturday» is false of it.
   */
  readonly restWeekdays: readonly number[] | null
  readonly restDates: readonly string[]
  readonly workDays: number
  readonly hours: number
  readonly seconds: number
}

/**
 * The seven cycles, from the case brief and `spec.md` §6 («JPMC M, K, M1 (Fri+Sat off),
 * M2–M5 single non-Friday rest days»). Every `restDates` list and every total is a golden
 * number stated for this case, never computed from an implementation (CONVENTIONS §5);
 * the first describe below checks each list against its own total before anything runs.
 */
const CONVENTIONS: readonly Convention[] = [
  {
    code: 'M',
    nameAr: 'راحة الجمعة',
    anchor: '2026-06-27',
    anchorWeekday: SATURDAY,
    cycleLengthDays: 7,
    segments: [
      ['work', 6],
      ['rest', 1],
    ],
    boundaryDay: null,
    restWeekdays: [FRIDAY],
    restDates: [...JULY_FRIDAYS],
    workDays: 26,
    hours: 208,
    seconds: 748_800,
  },
  {
    code: 'M1',
    nameAr: 'راحة الجمعة والسبت',
    anchor: '2026-06-28',
    anchorWeekday: SUNDAY,
    cycleLengthDays: 7,
    segments: [
      ['work', 5],
      ['rest', 2],
    ],
    boundaryDay: null,
    restWeekdays: [FRIDAY, SATURDAY],
    restDates: [
      '2026-07-03',
      '2026-07-04',
      '2026-07-10',
      '2026-07-11',
      '2026-07-17',
      '2026-07-18',
      '2026-07-24',
      '2026-07-25',
      '2026-07-31',
    ],
    workDays: 22,
    hours: 176,
    seconds: 633_600,
  },
  {
    code: 'M2',
    nameAr: 'راحة الاثنين',
    anchor: '2026-06-30',
    anchorWeekday: TUESDAY,
    cycleLengthDays: 7,
    segments: [
      ['work', 6],
      ['rest', 1],
    ],
    boundaryDay: null,
    restWeekdays: [MONDAY],
    restDates: ['2026-07-06', '2026-07-13', '2026-07-20', '2026-07-27'],
    workDays: 27,
    hours: 216,
    seconds: 777_600,
  },
  {
    code: 'M3',
    nameAr: 'راحة جمعة وسبت بالتناوب',
    anchor: '2026-06-28',
    anchorWeekday: SUNDAY,
    cycleLengthDays: 14,
    segments: [
      ['work', 12],
      ['rest', 2],
    ],
    boundaryDay: null,
    // The correction. No weekday set produces these four dates: they are two of July's
    // five Fridays and two of its four Saturdays, one fortnight apart.
    restWeekdays: null,
    restDates: ['2026-07-10', '2026-07-11', '2026-07-24', '2026-07-25'],
    workDays: 27,
    hours: 216,
    seconds: 777_600,
  },
  {
    code: 'M4',
    nameAr: 'راحة الثلاثاء',
    anchor: '2026-07-01',
    anchorWeekday: WEDNESDAY,
    cycleLengthDays: 7,
    segments: [
      ['work', 6],
      ['rest', 1],
    ],
    boundaryDay: null,
    restWeekdays: [TUESDAY],
    restDates: ['2026-07-07', '2026-07-14', '2026-07-21', '2026-07-28'],
    workDays: 27,
    hours: 216,
    seconds: 777_600,
  },
  {
    code: 'M5',
    nameAr: 'راحة الأحد',
    anchor: '2026-06-29',
    anchorWeekday: MONDAY,
    cycleLengthDays: 7,
    segments: [
      ['work', 6],
      ['rest', 1],
    ],
    boundaryDay: null,
    restWeekdays: [SUNDAY],
    restDates: ['2026-07-05', '2026-07-12', '2026-07-19', '2026-07-26'],
    workDays: 27,
    hours: 216,
    seconds: 777_600,
  },
  {
    code: 'K',
    nameAr: 'بلا راحة',
    anchor: '2026-06-28',
    anchorWeekday: SUNDAY,
    cycleLengthDays: 7,
    segments: [['work', 7]],
    // The one cycle whose segments are whole weeks, so PD-59 lets it name a boundary
    // weekday. It still generates no half-day: `SH-D8` has no handover moment.
    boundaryDay: SUNDAY,
    restWeekdays: [],
    restDates: [],
    workDays: 31,
    hours: 248,
    seconds: 892_800,
  },
]

/** The three numbers `gate.md` §2 states outright, keyed by the codes it states them for. */
const GATE_ROW_HOURS: ReadonlyArray<readonly [codes: readonly string[], hours: number]> = [
  [['M1'], 176],
  [['M2', 'M3', 'M4', 'M5'], 216],
  [['K'], 248],
]

/** The three JPMC Fridays M3 WORKS — the half of the correction a total cannot show. */
const M3_WORKED_FRIDAYS = ['2026-07-03', '2026-07-17', '2026-07-31'] as const

// ------------------------------------------------------------------ the readings

type DayRow = {
  date: string
  day_kind: string
  seconds: number
  shift_type_id: string | null
  boundary_split: boolean
  boundary_role: string | null
}

type GeneratedPattern = GenerateSummary['patterns'][number]

type Plan = {
  /** `code` → the summary R-2's dialog reads before it closes. */
  summaries: Map<string, GeneratedPattern>
  /** `code` → the `roster_pattern.id` the generator created. */
  patternIds: Map<string, string>
  /** `code` → `date` → the row the generator wrote. Absent where it wrote none. */
  days: Map<string, Map<string, DayRow>>
  /** Every `pattern_day` row the seven generations left behind. The floor reads this. */
  rowCount: number
}

function conventionOf(code: string): Convention {
  const convention = CONVENTIONS.find((row) => row.code === code)
  if (!convention) throw new Error(`no convention ${code} in this case`)
  return convention
}

function daysOf(plan: Plan, code: string): ReadonlyMap<string, DayRow> {
  const days = plan.days.get(code)
  if (!days) throw new Error(`the generator answered with no pattern ${code}`)
  return days
}

function summaryOf(plan: Plan, code: string): GeneratedPattern {
  const summary = plan.summaries.get(code)
  if (!summary) throw new Error(`the generator answered with no summary for ${code}`)
  return summary
}

/** The dates a generated month holds as rest, in date order. */
function restDatesOf(days: ReadonlyMap<string, DayRow>): string[] {
  return datesOf(PERIOD).filter((date) => days.get(date)?.day_kind === 'rest')
}

/** The dates a generated month holds as work, in date order. */
function workDatesOf(days: ReadonlyMap<string, DayRow>): string[] {
  return datesOf(PERIOD).filter((date) => days.get(date)?.day_kind === 'work')
}

/** What the cycle demands of one date, as one comparable string. */
function demanded(convention: Convention, date: string): string {
  return convention.restDates.includes(date) ? 'rest 0s' : `work ${OFFICE_DAY_SECONDS}s`
}

/** What the generator actually wrote there, as the same shape of string. */
function written(row: DayRow | undefined): string {
  return row === undefined ? 'no row at all' : `${row.day_kind} ${row.seconds}s`
}

/**
 * Every cell of every convention, compared date by date, with the count of cells it
 * actually reached.
 *
 * The count is returned rather than assumed because it is the only thing that separates
 * «seven correct months» from «no rows and nothing to disagree with». It walks the MONTH's
 * dates, not the generator's, so a day the generator never wrote is a disagreement and not
 * a cell silently skipped.
 */
function disagreements(plan: Plan): { lines: string[]; compared: number } {
  const lines: string[] = []
  let compared = 0
  for (const convention of CONVENTIONS) {
    const days = plan.days.get(convention.code) ?? new Map<string, DayRow>()
    for (const date of datesOf(PERIOD)) {
      compared += 1
      const expected = demanded(convention, date)
      const actual = written(days.get(date))
      if (expected !== actual) {
        lines.push(
          `${convention.code} on ${date}: the cycle demands ${expected}, the generator wrote ${actual}`,
        )
      }
    }
  }
  return { lines, compared }
}

// ------------------------------------------------------------------- the world

type World = {
  org: OrgFixture
  shifts: ShiftTypesFixture
  /** `code` → `cycle_definition.id`. */
  cycles: Map<string, string>
}

/**
 * The seven cycle definitions, written straight to `cycle_definition`.
 *
 * They are seeded rather than posted to `POST /cycles` on purpose: the gate row is about
 * what the GENERATOR can express, and routing the definitions through a second
 * unimplemented endpoint would make every case below red for two reasons at once. The
 * database still validates them — `cycle_definition_sequence_covers_cycle`,
 * `cycle_definition_boundaries_aligned` and `cycle_definition_anchor_on_boundary` all run
 * here — so a convention that cannot be stated as a cycle fails at this insert, which is
 * itself half of what «maximally configurable» has to mean.
 */
async function seedJpmcCycles(siteId: string, officeShiftId: string): Promise<Map<string, string>> {
  const ids = new Map<string, string>()
  for (const [index, convention] of CONVENTIONS.entries()) {
    const id = fixtureId('CYCB8', index + 1)
    const sequence = convention.segments.map(([kind, days]) => ({
      shift_type_id: kind === 'work' ? officeShiftId : null,
      days,
    }))
    await ownerPool().query(
      `INSERT INTO cycle_definition
         (id, scope_site_id, scope_department_id, code, name_ar, cycle_length_days,
          boundary_day, anchor_date, shift_sequence, transition_day_rule, created_by)
       VALUES ($1, $2, NULL, $3, $4, $5, $6, $7::date, $8::jsonb, 'split_at_handover', 'fixture')`,
      [
        id,
        siteId,
        `CY-JPMC-${convention.code}`,
        `JPMC — ${convention.nameAr}`,
        convention.cycleLengthDays,
        convention.boundaryDay,
        convention.anchor,
        JSON.stringify(sequence),
      ],
    )
    ids.set(convention.code, id)
  }
  return ids
}

async function buildWorld(): Promise<World> {
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
  const cycles = await seedJpmcCycles(org.siteId, shifts.officeId)
  return { org, shifts, cycles }
}

/**
 * Generates all seven months and reads back what landed in `pattern_day`.
 *
 * The generation goes over HTTP because that is the surface the gate row names and the one
 * R-2 drives. The comparison reads the rows directly: `pattern_day` IS the generator's
 * output (spec §2.1 emits it), and putting a list endpoint's paging default between the
 * corpus and 217 cells would let a truncated page read as a shorter month.
 *
 * `asStaff()` holds every permission on purpose — nothing here is about authorisation, and
 * a 403 must never be able to masquerade as a generator defect.
 */
async function generateAll(agent: Agent, world: World): Promise<Plan> {
  const summaries = new Map<string, GeneratedPattern>()
  const patternIds = new Map<string, string>()

  for (const convention of CONVENTIONS) {
    const cycleId = world.cycles.get(convention.code)
    if (!cycleId) throw new Error(`no cycle seeded for ${convention.code}`)

    const response = await agent.post(`/api/cycles/${cycleId}/generate`).send({
      from: FROM,
      to: TO,
      period_kind: 'monthly_slice',
      crew_offsets: [0],
      pattern_codes: [convention.code],
    })
    // 200 or 201 is P2-T04's to choose; `gates/p2/generate-idempotent.spec.ts` owns which.
    // What B8 needs is that the generation happened at all — today this is a 404.
    expect(response.status, response.text).toBeLessThan(300)

    const summary = response.body as GenerateSummary
    const pattern = summary.patterns?.find((row) => row.code === convention.code)
    expect(
      pattern,
      `${convention.code} must come back from its own cycle — a convention the generator ` +
        'cannot answer with is one this client cannot configure',
    ).toBeDefined()
    if (!pattern) continue
    summaries.set(convention.code, pattern)
    patternIds.set(convention.code, pattern.roster_pattern_id)
  }

  const { rows } = await ownerPool().query<DayRow & { code: string }>(
    `SELECT p.code,
            to_char(d.date, 'YYYY-MM-DD') AS date,
            d.day_kind, d.seconds, d.shift_type_id, d.boundary_split, d.boundary_role
       FROM pattern_day d
       JOIN roster_pattern p ON p.id = d.roster_pattern_id
      WHERE d.roster_pattern_id = ANY($1::text[])
      ORDER BY p.code, d.date`,
    [[...patternIds.values()]],
  )

  const days = new Map<string, Map<string, DayRow>>()
  for (const code of patternIds.keys()) days.set(code, new Map<string, DayRow>())
  for (const row of rows) days.get(row.code)?.set(row.date, row)

  return { summaries, patternIds, days, rowCount: rows.length }
}

/**
 * One contract per convention, each on its own person, each with an open-ended segment
 * from 1 July onto that convention's generated pattern.
 *
 * Every contract is live from 2026-01-01 (the fixture default) and never ends, so
 * `employed_days` is 31 for all seven and the totals below are the WHOLE month's — a walk
 * that clipped the period to the segment would still produce them, which is why
 * `employed_days` is asserted beside every total rather than trusted.
 */
async function assignAll(world: World, plan: Plan): Promise<Map<string, string>> {
  const contracts = new Map<string, string>()
  for (const [index, convention] of CONVENTIONS.entries()) {
    const patternId = plan.patternIds.get(convention.code)
    if (!patternId) throw new Error(`no generated pattern for ${convention.code}`)
    const contract = await seedContractFixture({
      n: index + 1,
      siteId: world.org.siteId,
      departmentId: world.org.openDepartmentId,
    })
    await seedAssignmentFixture({
      n: index + 1,
      employmentContractId: contract.id,
      rosterPatternId: patternId,
      validFrom: FROM,
    })
    contracts.set(convention.code, contract.id)
  }
  return contracts
}

// ------------------------------------------------------------------- the endpoints

async function requiredHours(agent: Agent, contractId: string): Promise<RequiredHoursResponse> {
  const response = await agent
    .get('/api/required-hours')
    .query({ contract: contractId, period: PERIOD })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RequiredHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract was asked for and one row must come back').toBe(1)
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/required-hours?contract=${contractId} returned no row`)
  return row
}

async function rosterHours(agent: Agent, contractId: string): Promise<RosterHoursResponse> {
  const response = await agent
    .get('/api/roster-hours')
    .query({ contract: contractId, period: PERIOD })
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RosterHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract was asked for and one row must come back').toBe(1)
  const row = body.rows.at(0)
  if (!row) throw new Error(`GET /api/roster-hours?contract=${contractId} returned no row`)
  return row
}

// ------------------------------------------------- the conventions, before anything runs

describe('B8 · the seven conventions as stated', () => {
  it('is seven conventions whose dates and totals are two statements of one month', () => {
    // The golden numbers are transcribed above so a reader can see them. This case is what
    // stops a typo in the transcription from becoming the standard the generator is held
    // to: if a rest date and a total ever disagree, it fails HERE, at the transcription,
    // rather than three describes down as "the generator is wrong".
    expect(CONVENTIONS.map((c) => c.code), 'M, M1…M5 and K — spec §6’s JPMC cycle list').toEqual([
      'M',
      'M1',
      'M2',
      'M3',
      'M4',
      'M5',
      'K',
    ])

    for (const convention of CONVENTIONS) {
      expect(
        convention.restDates.length + convention.workDays,
        `${convention.code} must account for all 31 days of July — a convention that leaves ` +
          'a day unclassified is one nobody can be paid against',
      ).toBe(DAYS_IN_JULY)
      expect(
        convention.workDays * OFFICE_DAY_SECONDS,
        `${convention.code} = ${convention.workDays} × 8 h; the hours and the dates must agree`,
      ).toBe(convention.seconds)
      expect(convention.hours * HOUR, `${convention.code} = ${convention.hours} h`).toBe(
        convention.seconds,
      )
      expect(
        new Set(convention.restDates).size,
        `${convention.code} names each of its rest dates once`,
      ).toBe(convention.restDates.length)
      expect(
        isoWeekday(convention.anchor),
        `${convention.code}'s anchor ${convention.anchor} is the phase that puts its rest run ` +
          'where it lands — a mistyped anchor moves every rest day and no total shows it',
      ).toBe(convention.anchorWeekday)
      expect(
        convention.segments.reduce((sum, [, days]) => sum + days, 0),
        `${convention.code}'s sequence must cover its cycle (migration 0200's own CHECK)`,
      ).toBe(convention.cycleLengthDays)

      // Six of the seven ARE a weekday set, and saying so here is what makes the seventh
      // mean something: `restWeekdays: null` on M3 is a claim, and this is where it is
      // checked rather than asserted about M3 alone in isolation.
      const weekdays = convention.restWeekdays
      if (weekdays !== null) {
        expect(
          datesOf(PERIOD).filter((date) => weekdays.includes(isoWeekday(date))),
          `${convention.code} is a weekday convention: its rest days are exactly July's ` +
            `dates on ISO weekday(s) [${weekdays.join(', ')}]. A convention whose dates and ` +
            'whose weekday set disagree is one of the two transcribed wrongly',
        ).toEqual([...convention.restDates])
      }
    }

    for (const [codes, hours] of GATE_ROW_HOURS) {
      for (const code of codes) {
        expect(
          conventionOf(code).hours,
          `the gate row claims ${code} = ${hours} h for JPMC July`,
        ).toBe(hours)
      }
    }
  })

  it('records the correction: M3 is not «one non-Friday rest day»', () => {
    // gate.md groups M2…M5 as «one non-Friday rest day». Three of them are.
    for (const code of ['M2', 'M4', 'M5']) {
      const convention = conventionOf(code)
      const weekdays = new Set(convention.restDates.map(isoWeekday))
      expect(
        [...weekdays],
        `${code} rests on exactly one weekday — that is what the gate row says of it`,
      ).toHaveLength(1)
      expect(
        weekdays.has(FRIDAY),
        `${code} is a NON-Friday convention; JPMC's Friday conventions are M and M1`,
      ).toBe(false)
    }

    // M3 is not. It is a fortnightly cycle resting on ALTERNATE Friday+Saturday pairs.
    const m3 = conventionOf('M3')
    expect(
      m3.cycleLengthDays,
      'M3 is a fourteen-day cycle; a seven-day one cannot skip a fortnight',
    ).toBe(14)
    expect(
      m3.restDates.map(isoWeekday),
      'M3 rests on Friday+Saturday PAIRS, not on one weekday and not on a non-Friday',
    ).toEqual([FRIDAY, SATURDAY, FRIDAY, SATURDAY])
    expect(
      m3.restWeekdays,
      'no weekday set reproduces M3: it takes two of July’s five Fridays and two of its ' +
        'four Saturdays, so «rests on Friday and Saturday» is false of it',
    ).toBeNull()
    // Proved rather than declared: the weekdays M3 rests ON, expanded over the month, are
    // M1's nine days and not M3's four. That gap IS the fortnightly skip.
    const m3Weekdays = new Set(m3.restDates.map(isoWeekday))
    expect(
      datesOf(PERIOD).filter((date) => m3Weekdays.has(isoWeekday(date))),
      'M3 rests on Fridays and Saturdays, and «Fridays and Saturdays» is nine days in July ' +
        '— M1’s nine. M3 takes four of them, which is why it cannot be stated as a weekday rule',
    ).toHaveLength(9)
    expect(
      JULY_FRIDAYS.filter((date) => !m3.restDates.includes(date)),
      'M3 WORKS three of July’s five Fridays — the half of the correction no total shows',
    ).toEqual([...M3_WORKED_FRIDAYS])

    // And the reason the error survived: all four agree on every number anybody checked.
    const four = ['M2', 'M3', 'M4', 'M5'].map(conventionOf)
    expect(
      new Set(four.map((c) => c.restDates.length)),
      'all four hold four rest days — a count cannot tell M3 from the other three',
    ).toEqual(new Set([4]))
    expect(
      new Set(four.map((c) => c.seconds)),
      'and all four total 216 h — which is why «one non-Friday rest day» went unread',
    ).toEqual(new Set([777_600]))
  })

  it('puts one more Friday than Saturday in July 2026 — M1’s nine are five and four', () => {
    const dates = datesOf(PERIOD)
    expect(dates, 'July 2026 has 31 days').toHaveLength(DAYS_IN_JULY)
    expect(
      dates.filter((date) => isoWeekday(date) === FRIDAY),
      'five Fridays: 3, 10, 17, 24 and 31 July',
    ).toEqual([...JULY_FRIDAYS])
    expect(
      dates.filter((date) => isoWeekday(date) === SATURDAY),
      'four Saturdays: 4, 11, 18 and 25 July — the month ends on a Friday with no Saturday ' +
        'after it, which is exactly the arithmetic a typed «Fri + Sat off» column gets wrong',
    ).toEqual([...JULY_SATURDAYS])

    const m1 = conventionOf('M1')
    expect(m1.restDates, 'M1 rests on every Friday AND every Saturday of the month').toEqual(
      [...JULY_FRIDAYS, ...JULY_SATURDAYS].toSorted(),
    )
    expect(
      m1.restDates.filter((date) => isoWeekday(date) === FRIDAY),
      'five of M1’s nine rest days are Fridays',
    ).toHaveLength(5)
    expect(
      m1.restDates.filter((date) => isoWeekday(date) === SATURDAY),
      'and four are Saturdays — nine, not eight and not ten',
    ).toHaveLength(4)
    expect(m1.restDates, 'nine rest days leave 22 worked = 176 h').toHaveLength(9)
  })

  it('has a comparator that names the day, and a count that could not have', () => {
    // ANTI-TAUTOLOGY. The comparator below is the only instrument in this file that can
    // see the M3 defect, so it is fed a real violation before it is trusted — and the
    // violation chosen is the one a count is blind to: M3 phase-shifted by one fortnight.
    // Same convention, same shape, same FOUR rest days, same 216 h, wrong dates.
    const correct: Plan = {
      summaries: new Map(),
      patternIds: new Map(),
      days: new Map(
        CONVENTIONS.map((convention) => [
          convention.code,
          new Map(
            datesOf(PERIOD).map((date): [string, DayRow] => {
              const rest = convention.restDates.includes(date)
              return [
                date,
                {
                  date,
                  day_kind: rest ? 'rest' : 'work',
                  seconds: rest ? 0 : OFFICE_DAY_SECONDS,
                  shift_type_id: rest ? null : 'SH-D8',
                  boundary_split: false,
                  boundary_role: null,
                },
              ]
            }),
          ),
        ]),
      ),
      rowCount: CELL_COUNT,
    }

    const clean = disagreements(correct)
    expect(clean.lines, 'fed the conventions back to themselves it must find nothing').toEqual([])
    expect(clean.compared, 'and it must have looked at all 217 cells to say so').toBe(CELL_COUNT)

    // The phase shift: rest on 3+4 and 17+18 instead of 10+11 and 24+25.
    const shifted = new Map(correct.days)
    const m3 = new Map(correct.days.get('M3')!)
    for (const date of ['2026-07-10', '2026-07-11', '2026-07-24', '2026-07-25']) {
      m3.set(date, { ...m3.get(date)!, day_kind: 'work', seconds: OFFICE_DAY_SECONDS })
    }
    for (const date of ['2026-07-03', '2026-07-04', '2026-07-17', '2026-07-18']) {
      m3.set(date, { ...m3.get(date)!, day_kind: 'rest', seconds: 0 })
    }
    shifted.set('M3', m3)

    // First: the checks this file refuses to rely on would BOTH have passed.
    expect(
      restDatesOf(m3),
      'the phase-shifted month still holds four rest days, still Friday+Saturday pairs',
    ).toHaveLength(4)
    expect(
      workDatesOf(m3).length * OFFICE_DAY_SECONDS,
      'and still totals 216 h — a count and a total see nothing wrong here',
    ).toBe(777_600)

    // And the comparator names all four days that moved, with both values on each.
    const found = disagreements({ ...correct, days: shifted })
    expect(
      found.lines,
      'a wrong rest DATE must come back named, with what the cycle demanded and what was ' +
        'written — this is the one defect gate.md itself made and no total can show',
    ).toEqual([
      `M3 on 2026-07-03: the cycle demands work ${OFFICE_DAY_SECONDS}s, the generator wrote rest 0s`,
      `M3 on 2026-07-04: the cycle demands work ${OFFICE_DAY_SECONDS}s, the generator wrote rest 0s`,
      `M3 on 2026-07-10: the cycle demands rest 0s, the generator wrote work ${OFFICE_DAY_SECONDS}s`,
      `M3 on 2026-07-11: the cycle demands rest 0s, the generator wrote work ${OFFICE_DAY_SECONDS}s`,
      `M3 on 2026-07-17: the cycle demands work ${OFFICE_DAY_SECONDS}s, the generator wrote rest 0s`,
      `M3 on 2026-07-18: the cycle demands work ${OFFICE_DAY_SECONDS}s, the generator wrote rest 0s`,
      `M3 on 2026-07-24: the cycle demands rest 0s, the generator wrote work ${OFFICE_DAY_SECONDS}s`,
      `M3 on 2026-07-25: the cycle demands rest 0s, the generator wrote work ${OFFICE_DAY_SECONDS}s`,
    ])

    // A month the generator never wrote at all is a disagreement on every one of its days,
    // not a walk that quietly found nothing to say.
    const missing = new Map(correct.days)
    missing.set('K', new Map())
    expect(
      disagreements({ ...correct, days: missing }).lines,
      'an empty pattern must produce 31 findings — otherwise a generator that produced ' +
        'nothing passes by comparing nothing',
    ).toHaveLength(DAYS_IN_JULY)
  })
})

// ------------------------------------------------------------- generated, not typed

describe('B8 · six rest conventions generated from cycle definitions', () => {
  let app: TestApp
  let agent: Agent
  let world: World

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    // Per TEST, not per file: `api/test/setup.ts` truncates in a `beforeEach`, so the
    // world is rebuilt for every case.
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('seeds an office shift with no handover — the premise of every split assertion', async () => {
    const { rows } = await ownerPool().query<{
      window_start: string
      window_end: string
      nominal_seconds: number
      handover_moment: string | null
    }>(
      `SELECT to_char(window_start, 'HH24:MI') AS window_start,
              to_char(window_end, 'HH24:MI') AS window_end,
              nominal_seconds, handover_moment
         FROM shift_type WHERE id = $1`,
      [world.shifts.officeId],
    )
    expect(rows[0]?.window_start, 'SH-D8 opens at 07:00').toBe('07:00')
    expect(rows[0]?.window_end, 'and closes at 15:00').toBe('15:00')
    expect(rows[0]?.nominal_seconds, 'an eight-hour day').toBe(OFFICE_DAY_SECONDS)
    expect(
      rows[0]?.handover_moment,
      'and hands over to nobody — with no handover moment there is nothing to split, so a ' +
        'six-hour day anywhere below would be a handover the generator invented',
    ).toBeNull()
  })

  it('answers with seven GENERATED patterns, not one of them authored', async () => {
    const plan = await generateAll(agent, world)
    expect(
      plan.patternIds.size,
      'seven rest conventions, seven patterns — FR-ROS-1 s «maximally configurable» is the ' +
        'claim that a client’s sixth convention needs no code',
    ).toBe(CONVENTIONS.length)

    const { rows } = await ownerPool().query<{
      code: string
      authored: boolean
      generated_from_cycle_id: string | null
      generator_version: number | null
      crew_offset: number | null
      period_kind: string
      period_start: string
      period_end: string
      days: string
    }>(
      `SELECT p.code, p.authored, p.generated_from_cycle_id, p.generator_version,
              p.crew_offset, p.period_kind,
              to_char(p.period_start, 'YYYY-MM-DD') AS period_start,
              to_char(p.period_end, 'YYYY-MM-DD') AS period_end,
              count(d.*)::text AS days
         FROM roster_pattern p
         LEFT JOIN pattern_day d ON d.roster_pattern_id = p.id
        WHERE p.id = ANY($1::text[])
        GROUP BY p.id
        ORDER BY p.code`,
      [[...plan.patternIds.values()]],
    )
    expect(rows, 'one row per convention').toHaveLength(CONVENTIONS.length)

    for (const row of rows) {
      const cycleId = world.cycles.get(row.code)
      expect(
        row.authored,
        `${row.code} must NOT be authored — the gate row's last clause is «generated from ` +
          'cycle definitions, not typed», and `authored` is generated in the database from ' +
          '`generated_from_cycle_id IS NULL`, so it cannot be set to say otherwise',
      ).toBe(false)
      expect(
        row.generated_from_cycle_id,
        `${row.code} must point back at its own cycle, not at another convention's`,
      ).toBe(cycleId)
      expect(
        row.generator_version,
        `${row.code} carries the version that produced it, or it cannot be regenerated`,
      ).not.toBeNull()
      expect(row.crew_offset, `${row.code} is its cycle read at offset 0`).toBe(0)
      expect(row.period_kind, `${row.code} is one month of a cycle (BR-14 identity)`).toBe(
        'monthly_slice',
      )
      expect(row.period_start, `${row.code} starts on 1 July`).toBe(FROM)
      expect(row.period_end, `${row.code} ends on 31 July`).toBe(TO)
      expect(
        Number(row.days ?? '0'),
        `${row.code} holds one row per day of July — a short month is a plan with a hole in it`,
      ).toBe(DAYS_IN_JULY)
    }
  })

  it('writes each convention’s rest DATES, not merely the right number of them', async () => {
    const plan = await generateAll(agent, world)

    // The floor first, so that "no disagreements" cannot mean "nothing was read".
    expect(
      plan.rowCount,
      'seven patterns × 31 days = 217 pattern_day cells. A generator that produced nothing ' +
        'must not pass this file by giving it nothing to disagree with',
    ).toBe(CELL_COUNT)

    const { lines, compared } = disagreements(plan)
    expect(
      lines,
      'every rest day on the date its cycle puts it. The count is what let gate.md call M3 ' +
        '«one non-Friday rest day» — four rest days, 216 h, and the wrong four days',
    ).toEqual([])
    expect(compared, 'and all 217 cells were actually compared to say so').toBe(CELL_COUNT)

    // Stated a second way, per convention, so a failure names the client's convention
    // rather than a cell.
    for (const convention of CONVENTIONS) {
      const days = daysOf(plan, convention.code)
      expect(
        restDatesOf(days),
        `${convention.code} (${convention.nameAr}) rests on exactly these dates`,
      ).toEqual([...convention.restDates])
      expect(
        workDatesOf(days),
        `${convention.code} works every other day of the month`,
      ).toHaveLength(convention.workDays)
    }
  })

  it('holds M3 to alternate Friday+Saturday pairs and works its other three Fridays', async () => {
    const plan = await generateAll(agent, world)
    const m3 = daysOf(plan, 'M3')

    expect(
      restDatesOf(m3),
      'M3 rests 10 + 11 and 24 + 25 July — a fortnightly cycle skips a Friday pair, which ' +
        'is the fact gate.md lost when it grouped M3 with M2, M4 and M5',
    ).toEqual([...conventionOf('M3').restDates])

    for (const date of M3_WORKED_FRIDAYS) {
      expect(
        m3.get(date)?.day_kind,
        `M3 WORKS Friday ${date}; a «non-Friday rest day» reading of it rests here`,
      ).toBe('work')
      expect(m3.get(date)?.seconds, `and works it for the full eight hours`).toBe(
        OFFICE_DAY_SECONDS,
      )
    }

    // The three that really are one non-Friday weekday, so the correction is stated against
    // its own control rather than in the abstract.
    for (const code of ['M2', 'M4', 'M5']) {
      const weekdays = new Set(restDatesOf(daysOf(plan, code)).map(isoWeekday))
      expect([...weekdays], `${code} really does rest on one weekday`).toHaveLength(1)
      expect(weekdays.has(FRIDAY), `${code} really is a non-Friday convention`).toBe(false)
    }
  })

  it('gives M1 nine rest days: five Fridays and four Saturdays', async () => {
    const plan = await generateAll(agent, world)
    const rest = restDatesOf(daysOf(plan, 'M1'))

    expect(rest, 'M1’s nine rest days, by date').toEqual([...conventionOf('M1').restDates])
    expect(
      rest.filter((date) => isoWeekday(date) === FRIDAY),
      'five Fridays — July 2026 ends on one',
    ).toEqual([...JULY_FRIDAYS])
    expect(
      rest.filter((date) => isoWeekday(date) === SATURDAY),
      'and four Saturdays. Five and four, not four and four: a «Fri + Sat off» month typed ' +
        'as four weekends is eight hours light and nobody re-reads July',
    ).toEqual([...JULY_SATURDAYS])
    expect(
      workDatesOf(daysOf(plan, 'M1')),
      '22 worked days, which is the 176 h the gate row states',
    ).toHaveLength(22)
  })

  it('gives K no rest day at all — its Fridays are work days', async () => {
    const plan = await generateAll(agent, world)

    const { rows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM pattern_day
        WHERE roster_pattern_id = $1 AND day_kind = 'rest'`,
      [plan.patternIds.get('K')],
    )
    expect(
      Number(rows[0]?.count ?? '0'),
      'K holds ZERO rest rows. A cycle of one seven-day work segment has no rest segment to ' +
        'emit, and a generator that inserted a weekly rest «because every roster has one» ' +
        'would take eight hours a week off a man JPMC pays for 31 days',
    ).toBe(0)

    const days = daysOf(plan, 'K')
    for (const date of JULY_FRIDAYS) {
      expect(days.get(date)?.day_kind, `K works Friday ${date} like any other day`).toBe('work')
    }
    expect(workDatesOf(days), 'all 31 days worked').toHaveLength(DAYS_IN_JULY)
    expect(restDatesOf(days), 'and none rested').toEqual([])
  })

  it('splits nothing: seven months of whole eight-hour days', async () => {
    const plan = await generateAll(agent, world)

    const { rows } = await ownerPool().query<{ code: string; date: string; seconds: number }>(
      `SELECT p.code, to_char(d.date, 'YYYY-MM-DD') AS date, d.seconds
         FROM pattern_day d
         JOIN roster_pattern p ON p.id = d.roster_pattern_id
        WHERE d.roster_pattern_id = ANY($1::text[])
          AND (d.boundary_split OR d.boundary_role IS NOT NULL)
        ORDER BY p.code, d.date`,
      [[...plan.patternIds.values()]],
    )
    expect(
      rows.map((row) => `${row.code} ${row.date} = ${row.seconds}s`),
      'SH-D8 has no handover_moment, so spec §2.1 transfers it whole and there is no half ' +
        'to emit. A boundary split here is a handover the generator invented — and K’s cycle ' +
        'DECLARES boundary_day = Sunday, so this also says a boundary weekday is not a split',
    ).toEqual([])

    // Said again from the other end: every worked second in this file is a whole office day.
    const worked = new Set<number>()
    for (const convention of CONVENTIONS) {
      for (const date of workDatesOf(daysOf(plan, convention.code))) {
        worked.add(daysOf(plan, convention.code).get(date)?.seconds ?? -1)
      }
    }
    expect(
      [...worked],
      'one distinct worked length across 187 work days: 28,800 s. A six-hour day appearing ' +
        'in an office month is the Phosphate boundary arithmetic leaking into a client that ' +
        'has no shift handover at all',
    ).toEqual([OFFICE_DAY_SECONDS])

    for (const convention of CONVENTIONS) {
      expect(
        summaryOf(plan, convention.code).boundary_split_days,
        `${convention.code}'s summary must report the same zero R-4 would render as half-cells`,
      ).toBe(0)
    }
  })
})

// -------------------------------------------------------------------- the totals

describe('B8 · the seven totals, through المطلوب', () => {
  let app: TestApp
  let agent: Agent
  let world: World

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    world = await buildWorld()
    agent = (await app.asStaff()).agent
  })

  it('answers 176 h, 216 h and 248 h for the contracts assigned to them', async () => {
    const plan = await generateAll(agent, world)
    const contracts = await assignAll(world, plan)

    for (const convention of CONVENTIONS) {
      const contractId = contracts.get(convention.code)
      if (!contractId) throw new Error(`no contract for ${convention.code}`)
      const required = await requiredHours(agent, contractId)

      expect(
        required.required.seconds,
        `${convention.code} (${convention.nameAr}) demands ${convention.hours} h of July — ` +
          'the number the gate row states, arrived at from a cycle length and an anchor and ' +
          'never from a typed month',
      ).toBe(convention.seconds)
      expect(
        required.employed_days,
        `${convention.code}'s man is live all month, so the total above is the whole month's ` +
          'and not a segment clipped to look right',
      ).toBe(DAYS_IN_JULY)
      expect(
        required.absence_reduction.seconds,
        'FR-ROS-4’s PH-adjacent reduction is zero here: July carries no holiday to be absent beside',
      ).toBe(0)
      expect(
        required.absence_source,
        'and the response names the source that returned the zero — «none» and «not knowable ' +
          'yet» are different answers (operations/rostering/index.ts)',
      ).toBe('NoAbsences')

      // The breakdown is the trace R-7 renders; it must add up to the number beside it and
      // must put the rest days on the same dates the pattern did.
      expect(
        required.breakdown,
        `${convention.code}'s breakdown carries one entry per employed day`,
      ).toHaveLength(DAYS_IN_JULY)
      expect(
        required.breakdown.reduce((total, entry) => total + entry.required_seconds, 0),
        `${convention.code}'s trace must sum to its own total, or R-7 shows a number the ` +
          'rows beneath it do not make',
      ).toBe(convention.seconds)
      expect(
        required.breakdown.filter((entry) => entry.day_kind === 'rest').map((entry) => entry.date),
        `${convention.code}'s rest days survive the walk on the dates the cycle put them`,
      ).toEqual([...convention.restDates])
    }
  })

  it('answers roster_hours identical to المطلوب — July 2026 carries no public holiday', async () => {
    const plan = await generateAll(agent, world)
    const contracts = await assignAll(world, plan)

    // PRD-INV-22: the two are DIFFERENT QUANTITIES and differ by exactly the PH days'
    // seconds. July 2026 has no public holiday anywhere in the JPMC workbook and this file
    // seeds no calendar, so the difference must be zero — and any gap is a PH day the walk
    // invented. `gates/p2/projection-ph-difference.spec.ts` owns the case where it is not.
    const { rows } = await ownerPool().query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pattern_day WHERE day_kind = 'public_holiday'",
    )
    expect(
      Number(rows[0]?.count ?? '0'),
      'the premise: nothing generated here is a public holiday',
    ).toBe(0)

    for (const convention of CONVENTIONS) {
      const contractId = contracts.get(convention.code)
      if (!contractId) throw new Error(`no contract for ${convention.code}`)
      const roster = await rosterHours(agent, contractId)

      expect(
        roster.roster.seconds,
        `${convention.code}'s roster_hours in a month with no PH is its المطلوب — BR-6a's ` +
          'denominator and the employee’s demand coincide only when no holiday is in the way',
      ).toBe(convention.seconds)
      expect(roster.employed_days, `${convention.code}'s man is live all month`).toBe(DAYS_IN_JULY)
      expect(
        roster.breakdown.reduce((total, entry) => total + entry.roster_seconds, 0),
        `${convention.code}'s roster trace sums to its own total`,
      ).toBe(convention.seconds)
    }

    // And the two endpoints must not be one endpoint: they answer under DIFFERENT KEYS and
    // neither ever returns the other's (PRD-INV-22, contracts/rostering/projection.ts).
    const anyContract = contracts.get('M1')
    if (!anyContract) throw new Error('no M1 contract')
    const required = await requiredHours(agent, anyContract)
    const roster = await rosterHours(agent, anyContract)
    expect(
      Object.hasOwn(required, 'roster'),
      'the required-hours response must not carry a `roster` key — one word for two ' +
        'quantities is the v1.0 defect INV-22 exists to prevent recurring',
    ).toBe(false)
    expect(
      Object.hasOwn(roster, 'required'),
      'and the roster-hours response must not carry a `required` key',
    ).toBe(false)
  })

  it('says the same seven numbers in the summary R-2’s dialog shows before it closes', async () => {
    const plan = await generateAll(agent, world)

    // A second, independent reading of the same month: the generation's own summary,
    // produced before anything is assigned to anybody. R-2 will not close its dialog until
    // somebody has looked at these (contracts/rostering/cycle.ts), so a summary that
    // disagrees with the projection is a planner told one number and paid another.
    for (const convention of CONVENTIONS) {
      const summary = summaryOf(plan, convention.code)
      expect(
        summary.months.map((month) => month.period),
        `${convention.code} was generated over one month and the summary reports one`,
      ).toEqual([PERIOD])
      expect(
        summary.months[0]?.required_seconds,
        `${convention.code}'s July المطلوب, as R-2 shows it before the dialog closes`,
      ).toBe(convention.seconds)
      expect(
        summary.months[0]?.roster_seconds,
        `${convention.code}'s roster_hours — equal here, because July holds no PH`,
      ).toBe(convention.seconds)
      expect(summary.total_seconds, `${convention.code} over the whole generated range`).toBe(
        convention.seconds,
      )
      expect(summary.work_days, `${convention.code} works ${convention.workDays} days`).toBe(
        convention.workDays,
      )
      expect(summary.rest_days, `${convention.code} rests ${convention.restDates.length}`).toBe(
        convention.restDates.length,
      )
    }

    // The floor once more, on the summaries rather than on the rows: seven months of 31
    // days apiece, and 187 of the 217 cells worked.
    expect(
      CONVENTIONS.reduce(
        (total, convention) =>
          total + summaryOf(plan, convention.code).work_days + summaryOf(plan, convention.code).rest_days,
        0,
      ),
      'seven patterns × 31 days = 217 days accounted for across the seven summaries',
    ).toBe(CELL_COUNT)
    expect(
      CONVENTIONS.reduce((total, convention) => total + summaryOf(plan, convention.code).work_days, 0),
      '187 of them worked: 26 + 22 + 27 + 27 + 27 + 27 + 31',
    ).toBe(187)
  })
})
